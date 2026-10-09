import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Request } from 'express';
import { Role } from '../generated/prisma/enums.js';

export const IS_PUBLIC_KEY = 'isPublic';
export const ROLES_KEY = 'roles';
export const ALLOW_RESTRICTED_KEY = 'allowRestricted';

/** The authenticated caller, attached to the request by AuthGuard. */
export interface Principal {
  id: string;
  email: string;
  role: Role;
  sessionId: string;
  /** false for a PROJECT_MANAGER / SALES_PROMOTER that no HR_MANAGER has hired yet. */
  isHired: boolean;
  /** true until an admin-created user replaces their temporary password. */
  mustChangePassword: boolean;
}
export type AuthedRequest = Request & { user?: Principal };

/** No authentication required. Use sparingly (login, refresh, logout, health). */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

/** Only these roles may call the route. Method-level overrides class-level. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);

/** Any authenticated user, whatever their role. Must be written explicitly. */
export const AnyRole = () => SetMetadata(ROLES_KEY, Object.values(Role));

/**
 * Opt-out of the "restricted account" block. By default RolesGuard rejects applicants
 * (unhired staff) and users who must change their password; only self-service routes
 * (profile, change-password, logout) should carry this.
 */
export const AllowRestricted = () => SetMetadata(ALLOW_RESTRICTED_KEY, true);

/** Injects the Principal: `me(@CurrentUser() user: Principal)`. */
export const CurrentUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): Principal => ctx.switchToHttp().getRequest<AuthedRequest>().user!,
);
