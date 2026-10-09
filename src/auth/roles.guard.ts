import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Role } from '../generated/prisma/enums.js';
import { audit } from './audit.js';
import { ALLOW_RESTRICTED_KEY, AuthedRequest, IS_PUBLIC_KEY, ROLES_KEY } from './decorators.js';

/**
 * Global guard #2: AUTHORIZATION (coarse). May this caller use this route?
 *  1. Role: the caller's role must be listed (@Roles / @AnyRole).
 *  2. Account state: applicants (unhired staff) and users who must change their password are
 *     blocked, unless the route opts out with @AllowRestricted().
 * Fails CLOSED: a route with no @Public / @Roles / @AnyRole is rejected for everyone.
 * Per-resource checks (ownership, tenant, scope) still belong in the service/data layer.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) return true;

    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const user = req.user;
    const allowed = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, targets);

    if (!allowed?.length || !user || !allowed.includes(user.role)) {
      return this.deny(req, allowed?.length ? 'role_not_allowed' : 'route_has_no_rule');
    }

    if (!this.reflector.getAllAndOverride<boolean>(ALLOW_RESTRICTED_KEY, targets)) {
      if (user.mustChangePassword) return this.deny(req, 'password_change_required', 'PASSWORD_CHANGE_REQUIRED');
      if (!user.isHired) return this.deny(req, 'not_hired', 'NOT_HIRED');
    }
    return true;
  }

  private deny(req: AuthedRequest, reason: string, code?: string): never {
    audit('authz.denied', { userId: req.user?.id, role: req.user?.role, method: req.method, path: req.path, reason });
    throw new ForbiddenException(code ? { statusCode: 403, error: 'Forbidden', message: code, code } : undefined);
  }
}
