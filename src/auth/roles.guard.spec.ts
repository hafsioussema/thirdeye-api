import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Role } from '../generated/prisma/enums.js';
import { ALLOW_RESTRICTED_KEY, Principal, ROLES_KEY } from './decorators.js';
import { RolesGuard } from './roles.guard.js';

const principal = (role: Role, over: Partial<Principal> = {}): Principal => ({
  id: 'u1', email: 'u@x.dev', role, sessionId: 's1', isHired: true, mustChangePassword: false, ...over,
});

function run(user: Principal | undefined, meta: Record<string, unknown>) {
  const reflector = { getAllAndOverride: (key: string) => meta[key] } as unknown as Reflector;
  const context = {
    getHandler: () => null,
    getClass: () => null,
    switchToHttp: () => ({ getRequest: () => ({ user, method: 'GET', path: '/x' }) }),
  } as unknown as ExecutionContext;
  return () => new RolesGuard(reflector).canActivate(context);
}

const hrOnly = { [ROLES_KEY]: [Role.HR_MANAGER] };

describe('RolesGuard', () => {
  it('fails closed when a route declares no rule', () => {
    expect(run(principal(Role.ADMIN), {})).toThrow(ForbiddenException);
  });

  it('allows a listed role and rejects the others', () => {
    expect(run(principal(Role.HR_MANAGER), hrOnly)()).toBe(true);
    expect(run(principal(Role.COMPANY), hrOnly)).toThrow(ForbiddenException);
  });

  it('blocks unhired staff and must-change-password users by default', () => {
    const meta = { [ROLES_KEY]: [Role.PROJECT_MANAGER, Role.HR_MANAGER] };
    expect(run(principal(Role.PROJECT_MANAGER, { isHired: false }), meta)).toThrow(/NOT_HIRED/);
    expect(run(principal(Role.HR_MANAGER, { mustChangePassword: true }), meta)).toThrow(/PASSWORD_CHANGE_REQUIRED/);
    expect(run(principal(Role.PROJECT_MANAGER), meta)()).toBe(true);
  });

  it('lets @AllowRestricted routes through for restricted users, but still checks the role', () => {
    const meta = { [ROLES_KEY]: [Role.PROJECT_MANAGER], [ALLOW_RESTRICTED_KEY]: true };
    expect(run(principal(Role.PROJECT_MANAGER, { isHired: false }), meta)()).toBe(true);
    expect(run(principal(Role.COMPANY), meta)).toThrow(ForbiddenException);
  });
});
