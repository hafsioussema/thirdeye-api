// Response shapes for Swagger only (controllers return plain objects). Keep in sync with
// PUBLIC_USER_SELECT (src/users/public-user.ts) and Issued (src/auth/auth.service.ts).
const ROLES = ['ADMIN', 'HYPERMARKET', 'COMPANY', 'PROJECT_MANAGER', 'SALES_PROMOTER', 'HR_MANAGER'];

export const USER_SCHEMA = {
  type: 'object',
  properties: {
    id: { type: 'string', format: 'uuid' },
    email: { type: 'string', format: 'email' },
    name: { type: 'string' },
    role: { type: 'string', enum: ROLES },
    isActive: { type: 'boolean' },
    mustChangePassword: { type: 'boolean', description: 'true until an admin-created user changes the temporary password' },
    hiredAt: { type: 'string', format: 'date-time', nullable: true, description: 'PROJECT_MANAGER / SALES_PROMOTER: null = applicant' },
    phone: { type: 'string', nullable: true },
    bio: { type: 'string', nullable: true },
    skills: { type: 'array', items: { type: 'string' } },
    createdAt: { type: 'string', format: 'date-time' },
  },
} as const;

/** Body of login / register / refresh. The refresh token travels in the httpOnly `refresh_token` cookie, never in the body. */
export const SESSION_SCHEMA = {
  type: 'object',
  properties: {
    accessToken: { type: 'string', description: 'JWT. Send as `Authorization: Bearer <token>`. Keep in memory only.' },
    expiresIn: { type: 'integer', description: 'Access token lifetime in seconds' },
    user: {
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        email: { type: 'string' },
        name: { type: 'string' },
        role: { type: 'string', enum: ROLES },
        hiredAt: { type: 'string', format: 'date-time', nullable: true },
        mustChangePassword: { type: 'boolean' },
      },
    },
  },
} as const;

export const ERROR_403_CODES =
  '403 with `code: "PASSWORD_CHANGE_REQUIRED"` or `"NOT_HIRED"` means the account is restricted; a 403 without `code` means the role may not call this route.';
