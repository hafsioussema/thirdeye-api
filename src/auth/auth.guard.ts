import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { env } from '../env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { audit } from './audit.js';
import { STAFF_ROLES } from './roles.js';
import { AuthedRequest, IS_PUBLIC_KEY } from './decorators.js';

/**
 * Global guard #1: AUTHENTICATION. Who is calling?
 * Verifies the access JWT, then loads the session + user from the DB so that
 * logout, deactivation and role changes take effect immediately (the token is
 * only a pointer to a session; it is never trusted for role/status).
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [ctx.getHandler(), ctx.getClass()])) return true;

    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const [scheme, token] = (req.headers.authorization ?? '').split(' ');
    if (scheme !== 'Bearer' || !token) throw this.deny(req, 'missing_token');

    let payload: { sub: string; sid: string };
    try {
      payload = await this.jwt.verifyAsync(token, {
        algorithms: ['HS256'],
        issuer: env.jwtIssuer,
        audience: env.jwtAudience,
      });
    } catch {
      throw this.deny(req, 'invalid_token');
    }

    const session = await this.prisma.session.findUnique({ where: { id: payload.sid }, include: { user: true } });
    if (!session || session.userId !== payload.sub || session.expiresAt <= new Date() || !session.user.isActive) {
      throw this.deny(req, 'session_invalid', payload.sub);
    }

    const { user } = session;
    req.user = {
      id: user.id,
      email: user.email,
      role: user.role,
      sessionId: session.id,
      isHired: !STAFF_ROLES.includes(user.role) || !!user.hiredAt,
      mustChangePassword: user.mustChangePassword,
    };
    return true;
  }

  private deny(req: AuthedRequest, reason: string, userId?: string) {
    audit('authn.denied', { reason, userId, method: req.method, path: req.path, ip: req.ip });
    return new UnauthorizedException();
  }
}
