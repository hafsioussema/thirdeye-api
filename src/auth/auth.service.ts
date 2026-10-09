import { BadRequestException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomBytes } from 'node:crypto';
import { env } from '../env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { UsersService } from '../users/users.service.js';
import { audit } from './audit.js';
import { Principal } from './decorators.js';
import type { RegisterDto } from './dto/auth.dto.js';
import { DUMMY_HASH, hashPassword, verifyPassword } from './password.js';

const MAX_FAILED_LOGINS = 5;
const LOCK_MS = 15 * 60_000;
const DAY_MS = 86_400_000;

export interface ClientMeta {
  ip?: string;
  userAgent?: string;
}

/** What the controller needs to answer: JSON body + the refresh cookie. */
interface IssuedUser {
  id: string;
  email: string;
  name: string;
  role: string;
  hiredAt: Date | null;
  mustChangePassword: boolean;
}

export interface Issued {
  accessToken: string;
  expiresIn: number;
  user: IssuedUser;
  refreshToken: string;
  refreshExpiresAt: Date;
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const newRefreshToken = () => randomBytes(32).toString('base64url');

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly users: UsersService,
  ) {}

  /** Public sign-up (role allowlist is enforced by RegisterDto). Logs the new user straight in. */
  async register(dto: RegisterDto, meta: ClientMeta): Promise<Issued> {
    const user = await this.users.createUser(dto);
    audit('user.registered', { userId: user.id, role: user.role, ...meta });
    return this.login(dto.email, dto.password, meta);
  }

  async login(email: string, password: string, meta: ClientMeta): Promise<Issued> {
    const user = await this.prisma.user.findUnique({ where: { email } });
    const usable = !!user && user.isActive && !(user.lockedUntil && user.lockedUntil > new Date());

    // Always burn one hash verification so unknown/locked/inactive/wrong-password look identical (timing too).
    const ok = await verifyPassword(password, usable ? user.passwordHash : await DUMMY_HASH);

    if (!usable || !ok) {
      if (usable) await this.recordFailedLogin(user.id);
      audit('login.failed', {
        email,
        userId: user?.id,
        reason: !user ? 'unknown_user' : !usable ? 'locked_or_inactive' : 'bad_password',
        ...meta,
      });
      throw new UnauthorizedException('Invalid credentials');
    }

    if (user.failedLogins || user.lockedUntil) {
      await this.prisma.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: null } });
    }
    const session = await this.createSession(user.id, meta);
    audit('login.success', { userId: user.id, role: user.role, sessionId: session.id, ...meta });
    return this.issue(user, session.id, session.refreshToken, session.expiresAt);
  }

  /** Rotating refresh. Each token works once; replaying an old one kills the session. */
  async refresh(token: string | undefined, meta: ClientMeta): Promise<Issued> {
    if (!token) throw new UnauthorizedException();
    const hash = sha256(token);
    const session = await this.prisma.session.findUnique({ where: { tokenHash: hash }, include: { user: true } });

    if (!session) {
      const replayed = await this.prisma.session.findFirst({ where: { prevTokenHash: hash } });
      if (replayed) {
        await this.prisma.session.deleteMany({ where: { id: replayed.id } });
        audit('refresh.reuse_detected', { userId: replayed.userId, sessionId: replayed.id, ...meta });
      }
      throw new UnauthorizedException();
    }

    const now = new Date();
    if (session.expiresAt <= now || !session.user.isActive) {
      await this.prisma.session.deleteMany({ where: { id: session.id } });
      audit('refresh.denied', { userId: session.userId, reason: 'expired_or_inactive', ...meta });
      throw new UnauthorizedException();
    }

    const next = newRefreshToken();
    const expiresAt = this.slideExpiry(session.absoluteExpiresAt);
    // Compare-and-swap on the old hash: of two concurrent refreshes with the same token, only one wins.
    const { count } = await this.prisma.session.updateMany({
      where: { id: session.id, tokenHash: hash },
      data: { tokenHash: sha256(next), prevTokenHash: hash, expiresAt, lastUsedAt: now, ...meta },
    });
    if (!count) throw new UnauthorizedException();

    audit('refresh.success', { userId: session.userId, sessionId: session.id, ...meta });
    return this.issue(session.user, session.id, next, expiresAt);
  }

  /** Idempotent: unknown/expired tokens are simply a no-op. */
  async logout(token: string | undefined) {
    if (!token) return;
    const hash = sha256(token);
    const { count } = await this.prisma.session.deleteMany({
      where: { OR: [{ tokenHash: hash }, { prevTokenHash: hash }] },
    });
    if (count) audit('logout', {});
  }

  async logoutAll(principal: Principal) {
    await this.prisma.session.deleteMany({ where: { userId: principal.id } });
    audit('logout.all', { userId: principal.id });
  }

  /** Changes the password and signs out every *other* device. */
  async changePassword(principal: Principal, currentPassword: string, newPassword: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: principal.id } });
    if (!(await verifyPassword(currentPassword, user.passwordHash))) {
      audit('password.change_failed', { userId: user.id });
      throw new BadRequestException('Current password is incorrect'); // not 401: the client would treat it as an expired session
    }
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: user.id },
        data: { passwordHash: await hashPassword(newPassword), mustChangePassword: false },
      }),
      this.prisma.session.deleteMany({ where: { userId: user.id, id: { not: principal.sessionId } } }),
    ]);
    audit('password.changed', { userId: user.id });
  }

  private slideExpiry(absoluteExpiresAt: Date): Date {
    return new Date(Math.min(Date.now() + env.refreshIdleDays * DAY_MS, absoluteExpiresAt.getTime()));
  }

  private async recordFailedLogin(userId: string) {
    const { failedLogins } = await this.prisma.user.update({
      where: { id: userId },
      data: { failedLogins: { increment: 1 } },
      select: { failedLogins: true },
    });
    if (failedLogins >= MAX_FAILED_LOGINS) {
      await this.prisma.user.update({
        where: { id: userId },
        data: { failedLogins: 0, lockedUntil: new Date(Date.now() + LOCK_MS) },
      });
      audit('login.locked', { userId });
    }
  }

  private async createSession(userId: string, meta: ClientMeta) {
    const refreshToken = newRefreshToken();
    const absoluteExpiresAt = new Date(Date.now() + env.refreshAbsoluteDays * DAY_MS);
    const session = await this.prisma.session.create({
      data: {
        userId,
        tokenHash: sha256(refreshToken),
        expiresAt: this.slideExpiry(absoluteExpiresAt),
        absoluteExpiresAt,
        ...meta,
      },
    });
    return { id: session.id, expiresAt: session.expiresAt, refreshToken };
  }

  private async issue(
    user: IssuedUser,
    sessionId: string,
    refreshToken: string,
    refreshExpiresAt: Date,
  ): Promise<Issued> {
    // Claims are only identity pointers (sub, sid). Role/status are re-read from the DB on every request.
    const accessToken = await this.jwt.signAsync({ sub: user.id, sid: sessionId });
    const { id, email, name, role, hiredAt, mustChangePassword } = user;
    const publicUser = { id, email, name, role, hiredAt, mustChangePassword };
    return { accessToken, expiresIn: env.accessTtlSeconds, user: publicUser, refreshToken, refreshExpiresAt };
  }
}
