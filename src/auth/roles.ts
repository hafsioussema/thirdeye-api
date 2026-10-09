import { Role } from '../generated/prisma/enums.js';

/** Roles that start as applicants and only get business access once an HR_MANAGER hires them. */
export const STAFF_ROLES: Role[] = [Role.PROJECT_MANAGER, Role.SALES_PROMOTER];

/** Roles anyone may register as via POST /auth/register. Anything else must be created by an ADMIN. */
export const SELF_SIGNUP_ROLES: Role[] = [Role.COMPANY, Role.PROJECT_MANAGER, Role.SALES_PROMOTER];

/** Roles an ADMIN may create via POST /users. */
export const ADMIN_CREATABLE_ROLES: Role[] = [Role.ADMIN, Role.HYPERMARKET, Role.HR_MANAGER];
