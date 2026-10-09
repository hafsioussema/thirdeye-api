import { Controller, Get } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { setupApp } from '../src/app.setup.js';
import { Roles } from '../src/auth/decorators.js';
import { hashPassword } from '../src/auth/password.js';
import { env } from '../src/env.js';
import { Role } from '../src/generated/prisma/enums.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

const PASSWORD = 'correct-horse-battery';
let app: NestExpressApplication;
let prisma: PrismaService;
const http = () => request(app.getHttpServer());

// Stand-in for any future business route of project managers / sales promoters.
@Controller('probe')
class ProbeController {
  @Roles(Role.PROJECT_MANAGER, Role.SALES_PROMOTER) @Get('staff')
  staff() {
    return { ok: true };
  }
}

async function makeUser(role: Role, over: { email?: string; hired?: boolean; mustChangePassword?: boolean } = {}) {
  return prisma.user.create({
    data: {
      email: over.email ?? `${role.toLowerCase()}@test.dev`,
      name: role,
      role,
      passwordHash: await hashPassword(PASSWORD),
      hiredAt: over.hired ? new Date() : null,
      mustChangePassword: over.mustChangePassword ?? false,
    },
  });
}

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const register = (body: Record<string, unknown>) =>
  http().post('/api/auth/register').send({ name: 'N', password: PASSWORD, ...body });

async function login(email: string, password = PASSWORD) {
  const res = await http().post('/api/auth/login').send({ email, password });
  const cookie = (res.headers['set-cookie'] as unknown as string[] | undefined)?.[0]?.split(';')[0];
  return { res, cookie, token: res.body.accessToken as string };
}

beforeAll(async () => {
  const mod = await Test.createTestingModule({ imports: [AppModule], controllers: [ProbeController] }).compile();
  app = mod.createNestApplication<NestExpressApplication>();
  setupApp(app);
  await app.init();
  prisma = app.get(PrismaService);
});
afterAll(() => app.close());
beforeEach(async () => {
  await prisma.$executeRaw`TRUNCATE "Session", "User" CASCADE`;
});

describe('authentication', () => {
  it('rejects requests without a token, and public routes stay open', async () => {
    await http().get('/api/users/me').expect(401);
    await http().get('/api/health').expect(200);
  });

  it('login returns an access token + httpOnly refresh cookie, never the hash or refresh token in the body', async () => {
    await makeUser(Role.HR_MANAGER);
    const { res } = await login('hr_manager@test.dev');
    expect(res.status).toBe(200);
    expect(res.body.accessToken).toBeTruthy();
    expect(res.body.user).toMatchObject({ email: 'hr_manager@test.dev', role: 'HR_MANAGER' });
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|refresh/i);
    expect((res.headers['set-cookie'] as unknown as string[])[0]).toContain('HttpOnly');
    expect((res.headers['set-cookie'] as unknown as string[])[0]).toContain('Path=/api/auth');
  });

  it('gives the same answer for unknown user and wrong password', async () => {
    await makeUser(Role.COMPANY);
    const a = await login('nobody@test.dev');
    const b = await login('company@test.dev', 'wrong-password-123');
    expect(a.res.status).toBe(401);
    expect(b.res.status).toBe(401);
    expect(a.res.body).toEqual(b.res.body);
  });

  it('locks the account after 5 failures, even for the right password', async () => {
    await makeUser(Role.COMPANY);
    for (let i = 0; i < 5; i++) await login('company@test.dev', 'wrong-password-123');
    expect((await login('company@test.dev')).res.status).toBe(401);
  });

  it('rejects forged tokens (wrong secret, wrong audience)', async () => {
    const u = await makeUser(Role.HR_MANAGER);
    const { cookie } = await login(u.email);
    expect(cookie).toBeTruthy();
    const session = await prisma.session.findFirstOrThrow();
    const payload = { sub: u.id, sid: session.id };
    const wrongSecret = await new JwtService({ secret: 'x'.repeat(40) }).signAsync(payload, {
      issuer: env.jwtIssuer, audience: env.jwtAudience,
    });
    const wrongAud = await new JwtService({ secret: env.jwtSecret }).signAsync(payload, {
      issuer: env.jwtIssuer, audience: 'someone-else',
    });
    await http().get('/api/users/me').set('Authorization', `Bearer ${wrongSecret}`).expect(401);
    await http().get('/api/users/me').set('Authorization', `Bearer ${wrongAud}`).expect(401);
  });
});

describe('refresh rotation', () => {
  it('rotates the token and kills the session when an old one is replayed', async () => {
    await makeUser(Role.SALES_PROMOTER);
    const { cookie: c1 } = await login('sales_promoter@test.dev');

    const r2 = await http().post('/api/auth/refresh').set('Cookie', c1!).expect(200);
    const c2 = (r2.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
    expect(c2).not.toBe(c1);
    await http().get('/api/users/me').set('Authorization', `Bearer ${r2.body.accessToken}`).expect(200);

    await http().post('/api/auth/refresh').set('Cookie', c1!).expect(401); // replay of the old token = theft signal
    await http().post('/api/auth/refresh').set('Cookie', c2).expect(401); // so even the newest one is now dead
    await http().get('/api/users/me').set('Authorization', `Bearer ${r2.body.accessToken}`).expect(401);
  });

  it('refuses refresh without a cookie', async () => {
    await http().post('/api/auth/refresh').expect(401);
  });
});

describe('logout and revocation take effect immediately', () => {
  it('logout invalidates the access token and the refresh token', async () => {
    await makeUser(Role.COMPANY);
    const { cookie, token } = await login('company@test.dev');
    await http().post('/api/auth/logout').set('Cookie', cookie!).expect(204);
    await http().get('/api/users/me').set('Authorization', `Bearer ${token}`).expect(401);
    await http().post('/api/auth/refresh').set('Cookie', cookie!).expect(401);
  });

  it('a role change in the DB applies to tokens already issued', async () => {
    const u = await makeUser(Role.HR_MANAGER);
    const { token } = await login(u.email);
    await http().get('/api/users').set('Authorization', `Bearer ${token}`).expect(200);
    await prisma.user.update({ where: { id: u.id }, data: { role: Role.COMPANY } });
    await http().get('/api/users').set('Authorization', `Bearer ${token}`).expect(403);
  });

  it('change-password signs out other devices and invalidates the old password', async () => {
    await makeUser(Role.PROJECT_MANAGER);
    const a = await login('project_manager@test.dev');
    const b = await login('project_manager@test.dev');
    await http()
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${a.token}`)
      .send({ currentPassword: PASSWORD, newPassword: 'a-brand-new-password' })
      .expect(204);
    await http().get('/api/users/me').set('Authorization', `Bearer ${a.token}`).expect(200);
    await http().get('/api/users/me').set('Authorization', `Bearer ${b.token}`).expect(401);
    expect((await login('project_manager@test.dev')).res.status).toBe(401);
    expect((await login('project_manager@test.dev', 'a-brand-new-password')).res.status).toBe(200);
  });
});

describe('self sign-up', () => {
  it.each([Role.COMPANY, Role.PROJECT_MANAGER, Role.SALES_PROMOTER])('%s can register and is logged in', async (role) => {
    const res = await register({ email: `${role}@Test.dev `, role }).expect(201);
    expect(res.body.accessToken).toBeTruthy();
    expect(res.body.user).toMatchObject({ email: `${role.toLowerCase()}@test.dev`, role, mustChangePassword: false });
    await http().get('/api/users/me').set(bearer(res.body.accessToken)).expect(200);
  });

  it.each([Role.ADMIN, Role.HR_MANAGER, Role.HYPERMARKET])('cannot register as %s', async (role) => {
    await register({ email: 'x@test.dev', role }).expect(400);
    expect(await prisma.user.count()).toBe(0);
  });

  it('rejects privileged fields and duplicate emails', async () => {
    await register({ email: 'x@test.dev', role: Role.COMPANY, hiredAt: new Date(), isActive: true }).expect(400);
    await register({ email: 'x@test.dev', role: Role.COMPANY }).expect(201);
    await register({ email: 'X@test.dev', role: Role.COMPANY }).expect(409);
  });
});

describe('applicants and hiring', () => {
  it('an unhired project manager can log in and edit their profile but nothing else', async () => {
    const { body } = await register({ email: 'pm@test.dev', role: Role.PROJECT_MANAGER }).expect(201);
    const auth = bearer(body.accessToken);
    expect(body.user.hiredAt).toBeNull();

    const profile = await http()
      .patch('/api/users/me/profile')
      .set(auth)
      .send({ skills: ['negotiation', 'merchandising'], phone: '+216 20 000 000', bio: 'Ten years in retail' })
      .expect(200);
    expect(profile.body.skills).toEqual(['negotiation', 'merchandising']);

    await http().get('/api/probe/staff').set(auth).expect(403).expect((r) => expect(r.body.code).toBe('NOT_HIRED'));
    await http().get('/api/users').set(auth).expect(403);
  });

  it('profile edits accept only profile fields', async () => {
    const { body } = await register({ email: 'sp@test.dev', role: Role.SALES_PROMOTER }).expect(201);
    for (const evil of [{ role: Role.ADMIN }, { hiredAt: new Date() }, { isActive: true }, { email: 'a@b.dev' }]) {
      await http().patch('/api/users/me/profile').set(bearer(body.accessToken)).send(evil).expect(400);
    }
    await http().patch('/api/users/me/profile').set(bearer(body.accessToken)).send({ skills: ['a', 'a'] }).expect(400);
  });

  it('non-staff roles cannot use the staff profile route', async () => {
    const { body } = await register({ email: 'co@test.dev', role: Role.COMPANY }).expect(201);
    await http().patch('/api/users/me/profile').set(bearer(body.accessToken)).send({ bio: 'x' }).expect(403);
  });

  it('HR hires an applicant, who then gets business access without logging in again', async () => {
    await makeUser(Role.HR_MANAGER);
    const hr = await login('hr_manager@test.dev');
    const { body } = await register({ email: 'pm@test.dev', role: Role.PROJECT_MANAGER }).expect(201);
    await http().get('/api/probe/staff').set(bearer(body.accessToken)).expect(403);

    await http().patch(`/api/users/${body.user.id}/hire`).set(bearer(hr.token)).expect(200).expect((r) => {
      expect(r.body.hiredAt).toBeTruthy();
    });
    await http().get('/api/probe/staff').set(bearer(body.accessToken)).expect(200);
    await http().patch(`/api/users/${body.user.id}/hire`).set(bearer(hr.token)).expect(409);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: body.user.id } })).hiredById).toBe(
      (await prisma.user.findFirstOrThrow({ where: { role: Role.HR_MANAGER } })).id,
    );
  });

  it('nobody but HR can hire; HR cannot hire non-staff', async () => {
    await makeUser(Role.HR_MANAGER);
    await makeUser(Role.ADMIN);
    const applicant = await makeUser(Role.SALES_PROMOTER);
    const company = await makeUser(Role.COMPANY);
    const hr = await login('hr_manager@test.dev');
    const admin = await login('admin@test.dev');
    const co = await login('company@test.dev');
    await http().patch(`/api/users/${applicant.id}/hire`).set(bearer(admin.token)).expect(403);
    await http().patch(`/api/users/${applicant.id}/hire`).set(bearer(co.token)).expect(403);
    await http().patch(`/api/users/${company.id}/hire`).set(bearer(hr.token)).expect(404);
  });
});

describe('admin-managed accounts', () => {
  it('admin creates HR_MANAGER / HYPERMARKET / ADMIN with a temporary password; nobody else can', async () => {
    await makeUser(Role.ADMIN);
    const admin = await login('admin@test.dev');
    for (const role of [Role.HR_MANAGER, Role.HYPERMARKET, Role.ADMIN]) {
      const res = await http()
        .post('/api/users')
        .set(bearer(admin.token))
        .send({ email: `new-${role}@test.dev`, name: 'N', password: PASSWORD, role })
        .expect(201);
      expect(res.body).toMatchObject({ role, mustChangePassword: true });
      expect(JSON.stringify(res.body)).not.toMatch(/passwordHash/);
    }
    for (const role of [Role.COMPANY, Role.PROJECT_MANAGER, Role.SALES_PROMOTER]) {
      await http()
        .post('/api/users')
        .set(bearer(admin.token))
        .send({ email: `no-${role}@test.dev`, name: 'N', password: PASSWORD, role })
        .expect(400);
    }

    for (const role of [Role.HR_MANAGER, Role.HYPERMARKET, Role.COMPANY, Role.PROJECT_MANAGER, Role.SALES_PROMOTER]) {
      await makeUser(role, { hired: true });
      const { token } = await login(`${role.toLowerCase()}@test.dev`);
      await http()
        .post('/api/users')
        .set(bearer(token))
        .send({ email: 'x@test.dev', name: 'N', password: PASSWORD, role: Role.HR_MANAGER })
        .expect(403);
    }
  });

  it('a user with a temporary password is blocked everywhere except changing it', async () => {
    await makeUser(Role.HR_MANAGER, { mustChangePassword: true });
    const { token, res } = await login('hr_manager@test.dev');
    expect(res.body.user.mustChangePassword).toBe(true);
    const auth = bearer(token);

    await http().get('/api/users').set(auth).expect(403).expect((r) => expect(r.body.code).toBe('PASSWORD_CHANGE_REQUIRED'));
    await http().get('/api/users/me').set(auth).expect(200);
    await http()
      .post('/api/auth/change-password')
      .set(auth)
      .send({ currentPassword: PASSWORD, newPassword: 'my-own-new-password' })
      .expect(204);
    await http().get('/api/users').set(auth).expect(200);
  });
});

describe('authorization scope (RBAC + data layer)', () => {
  it('HR sees and manages only project managers and sales promoters', async () => {
    await makeUser(Role.HR_MANAGER);
    for (const role of [Role.ADMIN, Role.HYPERMARKET, Role.COMPANY, Role.PROJECT_MANAGER, Role.SALES_PROMOTER]) {
      await makeUser(role);
    }
    const hr = await login('hr_manager@test.dev');
    const auth = bearer(hr.token);

    const list = await http().get('/api/users').set(auth).expect(200);
    expect(list.body.map((u: { role: Role }) => u.role).sort()).toEqual([Role.PROJECT_MANAGER, Role.SALES_PROMOTER]);

    // a filter must never widen the scope
    expect((await http().get(`/api/users?role=${Role.ADMIN}`).set(auth).expect(200)).body).toEqual([]);
    expect((await http().get('/api/users?hired=false').set(auth).expect(200)).body).toHaveLength(2);
    await http().get('/api/users?role=NOPE').set(auth).expect(400);

    for (const role of [Role.ADMIN, Role.HYPERMARKET, Role.COMPANY]) {
      const target = await prisma.user.findFirstOrThrow({ where: { role } });
      await http().patch(`/api/users/${target.id}/deactivate`).set(auth).expect(404);
      expect((await prisma.user.findUniqueOrThrow({ where: { id: target.id } })).isActive).toBe(true);
    }
    const staff = await prisma.user.findFirstOrThrow({ where: { role: Role.SALES_PROMOTER } });
    await http().patch(`/api/users/${staff.id}/deactivate`).set(auth).expect(200);
  });

  it('admin sees everyone and can deactivate anyone but themselves', async () => {
    const admin0 = await makeUser(Role.ADMIN);
    const hr = await makeUser(Role.HR_MANAGER);
    await makeUser(Role.COMPANY);
    const admin = await login('admin@test.dev');
    const auth = bearer(admin.token);
    expect((await http().get('/api/users').set(auth).expect(200)).body).toHaveLength(3);
    await http().patch(`/api/users/${admin0.id}/deactivate`).set(auth).expect(400);
    await http().patch(`/api/users/${hr.id}/deactivate`).set(auth).expect(200);
  });

  it('only ADMIN and HR_MANAGER can list users', async () => {
    for (const role of Object.values(Role)) await makeUser(role, { hired: true });
    for (const role of Object.values(Role)) {
      const { token } = await login(`${role.toLowerCase()}@test.dev`);
      await http().get('/api/users/me').set(bearer(token)).expect(200);
      await http().get('/api/users').set(bearer(token)).expect(role === Role.ADMIN || role === Role.HR_MANAGER ? 200 : 403);
    }
  });

  it('deactivating a user cuts off their live access token and blocks login', async () => {
    await makeUser(Role.HR_MANAGER);
    const target = await makeUser(Role.SALES_PROMOTER, { hired: true });
    const hr = await login('hr_manager@test.dev');
    const victim = await login(target.email);
    await http().patch(`/api/users/${target.id}/deactivate`).set(bearer(hr.token)).expect(200);
    await http().get('/api/users/me').set(bearer(victim.token)).expect(401);
    expect((await login(target.email)).res.status).toBe(401);
  });
});

describe('swagger', () => {
  it('serves the OpenAPI document with every route and both security schemes', async () => {
    const res = await http().get('/api/docs-json').expect(200);
    expect(Object.keys(res.body.paths)).toEqual(
      expect.arrayContaining(['/api/auth/login', '/api/auth/register', '/api/users', '/api/users/{id}/hire', '/api/health']),
    );
    expect(res.body.components.securitySchemes).toMatchObject({ bearer: { type: 'http' }, refresh_token: { type: 'apiKey' } });
    await http().get('/api/docs').expect(200);
  });
});
