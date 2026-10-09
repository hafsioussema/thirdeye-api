# Working in thirdeye-api

NestJS 12 (ESM) + Prisma + PostgreSQL. Start with `README.md`. **Before touching anything auth-related read `docs/AUTH.md`.** All commands (run, test, migrate, Docker, troubleshooting) are in `docs/COMMANDS.md`.

## Non-negotiables
* Every route declares `@Public()`, `@AnyRole()` or `@Roles(...)`. No decorator = 403 (fail-closed). Don't add guards per controller; they are global.
* Applicants (unhired PROJECT_MANAGER/SALES_PROMOTER) and users with a temporary password are blocked from every route by default. Add `@AllowRestricted()` only to self-service routes, never to business routes.
* Who can sign up / be created by an Admin lives in `src/auth/roles.ts`. Don't open sign-up to other roles in a DTO.
* Identity/scope comes from `@CurrentUser()` (the `Principal`), never from body/query/params. Filter rows by the principal inside the query (combine scope with user filters via `AND`, never spread).
* Never return `passwordHash` or raw `User` rows; use `PUBLIC_USER_SELECT`.
* Document every route in Swagger: `@ApiOperation` with who may call it, `@ApiBearerAuth()` on protected controllers, response schema in `src/swagger-schemas.ts`. Build with the Nest CLI (`npm run build`) so DTO schemas are generated.
* Inputs go through DTO classes (`class-validator`); unknown fields are rejected.
* Never log or return passwords, tokens or hashes. Use `audit(...)` for privileged actions.
* Role/status are read from the DB each request, not from the JWT. Don't put roles in the token.

## Conventions
* ESM: relative imports end in `.js` (`'./auth/decorators.js'`). Types used in decorated signatures need `import type`.
* Prisma client is generated into `src/generated` (gitignored): `npm install` or `npx prisma generate`. Schema changes need a migration (`npm run db:migrate -- --name x`).
* Use npm 11. Run `npm test`, `npm run test:e2e` (needs `docker compose up -d db`) and `npm run lint` before finishing.
