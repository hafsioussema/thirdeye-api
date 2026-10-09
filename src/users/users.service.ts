import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { audit } from '../auth/audit.js';
import type { Principal } from '../auth/decorators.js';
import { hashPassword } from '../auth/password.js';
import { STAFF_ROLES } from '../auth/roles.js';
import { Prisma } from '../generated/prisma/client.js';
import { Role } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateUserDto, ListUsersQuery, UpdateProfileDto } from './dto/user.dto.js';
import { PUBLIC_USER_SELECT } from './public-user.js';

interface NewUser {
  email: string;
  name: string;
  role: Role;
  password: string;
  mustChangePassword?: boolean;
}

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * THE data-layer scope rule: which users may this actor see or manage?
   * ADMIN: everyone. HR_MANAGER: only project managers and sales promoters.
   * Every query that touches "other users" must AND this in (never spread it, a filter could override it).
   */
  private scopeFor(actor: Principal): Prisma.UserWhereInput {
    return actor.role === Role.ADMIN ? {} : { role: { in: STAFF_ROLES } };
  }

  /** Shared by self sign-up and admin creation. Callers decide which roles are allowed. */
  async createUser(data: NewUser) {
    try {
      return await this.prisma.user.create({
        data: {
          email: data.email,
          name: data.name,
          role: data.role,
          mustChangePassword: data.mustChangePassword ?? false,
          passwordHash: await hashPassword(data.password),
        },
        select: PUBLIC_USER_SELECT,
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('Email already in use');
      }
      throw e;
    }
  }

  /** Admin creates an account with a temporary password the user must change on first login. */
  async adminCreate(dto: CreateUserDto, actor: Principal) {
    const user = await this.createUser({ email: dto.email, name: dto.name, role: dto.role, password: dto.password, mustChangePassword: true });
    audit('user.created', { actorId: actor.id, userId: user.id, role: user.role });
    return user;
  }

  // Capped: add cursor pagination when a screen needs more than 100.
  list(actor: Principal, q: ListUsersQuery) {
    const filters: Prisma.UserWhereInput = {
      role: q.role,
      hiredAt: q.hired === undefined ? undefined : q.hired ? { not: null } : null,
    };
    return this.prisma.user.findMany({
      where: { AND: [this.scopeFor(actor), filters] },
      select: PUBLIC_USER_SELECT,
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  me(actor: Principal) {
    return this.prisma.user.findUniqueOrThrow({ where: { id: actor.id }, select: PUBLIC_USER_SELECT });
  }

  /** A user can only ever edit their own row; the id comes from the token, not the request. */
  updateProfile(actor: Principal, dto: UpdateProfileDto) {
    return this.prisma.user.update({ where: { id: actor.id }, data: dto, select: PUBLIC_USER_SELECT });
  }

  /** HR_MANAGER turns an applicant (PROJECT_MANAGER / SALES_PROMOTER) into hired staff. */
  async hire(id: string, actor: Principal) {
    const target = await this.prisma.user.findFirst({
      where: { AND: [{ id }, this.scopeFor(actor), { role: { in: STAFF_ROLES } }] },
      select: { hiredAt: true, isActive: true },
    });
    if (!target) throw new NotFoundException();
    if (!target.isActive) throw new BadRequestException('User is deactivated');
    if (target.hiredAt) throw new ConflictException('Already hired');

    // Guarded by hiredAt: null so two concurrent hires can't both succeed.
    const { count } = await this.prisma.user.updateMany({
      where: { id, hiredAt: null },
      data: { hiredAt: new Date(), hiredById: actor.id },
    });
    if (!count) throw new ConflictException('Already hired');
    audit('user.hired', { actorId: actor.id, userId: id });
    return this.prisma.user.findUniqueOrThrow({ where: { id }, select: PUBLIC_USER_SELECT });
  }

  /** Deactivating also deletes every session, so access is cut off immediately. */
  async deactivate(id: string, actor: Principal) {
    if (id === actor.id) throw new BadRequestException('You cannot deactivate yourself');
    const found = await this.prisma.user.findFirst({ where: { AND: [{ id }, this.scopeFor(actor)] }, select: { id: true } });
    if (!found) throw new NotFoundException();
    const [user] = await this.prisma.$transaction([
      this.prisma.user.update({ where: { id }, data: { isActive: false }, select: PUBLIC_USER_SELECT }),
      this.prisma.session.deleteMany({ where: { userId: id } }),
    ]);
    audit('user.deactivated', { actorId: actor.id, userId: id });
    return user;
  }
}
