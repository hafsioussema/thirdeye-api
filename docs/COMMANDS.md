# Commands cheat sheet

Every command is run from the repository root. Conventions: Node 22+, **npm 11+** (`npm i -g npm@11`; npm 10 crashes on this dependency tree), Docker running.
`$PORT` is the host port from `.env` (3000 by default). The API lives under `/api`.

## First-time setup

```bash
cp .env.example .env     # then set JWT_SECRET (generator command is inside the file) and SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD
docker compose up -d db  # Postgres on localhost:5434, creates the thirdeye + thirdeye_test databases
npm install              # installs deps and generates the Prisma client (postinstall)
npm run db:migrate       # applies migrations to the dev database
npm run seed             # creates the first ADMIN from SEED_ADMIN_*
npm run start:dev        # http://localhost:$PORT/api/health
```

## Run the app

| Command | What it does |
|---|---|
| `npm run start:dev` | Watch mode (restarts on change). Daily driver |
| `npm run start:debug` | Watch mode with the Node inspector attached |
| `npm run build` | Compile to `dist/` (also copies the Prisma engine) |
| `npm run start:prod` | Run the compiled app (`node dist/main`); run `build` first |
| `docker compose up -d --build` | Postgres + API in containers. API on `http://localhost:$PORT/api` |
| `docker compose up -d db` | Only Postgres (use with `start:dev` or the tests) |

## Tests, lint, format

| Command | What it does |
|---|---|
| `npm test` | Unit tests (`src/**/*.spec.ts`), no database needed |
| `npm run test:watch` | Unit tests in watch mode |
| `npm run test:cov` | Unit tests with coverage |
| `npm run test:e2e` | End-to-end tests (`test/*.e2e-spec.ts`) against the `thirdeye_test` DB. Needs `docker compose up -d db`. Applies migrations to the test DB itself and **truncates its users/sessions** |
| `npx vitest run --config ./vitest.config.e2e.ts -t "hires an applicant"` | Run e2e tests whose name matches |
| `npm run lint` | oxlint with type-aware rules (`src/` and `test/`) |
| `npm run format` | Prettier over `src/` and `test/` |
| `npx tsc --noEmit` | Typecheck only |

Before calling a change done: `npm run lint && npm test && npm run test:e2e`.

## Database (Prisma + Postgres)

| Command | What it does |
|---|---|
| `npm run db:migrate` | Dev: apply pending migrations; if `prisma/schema.prisma` changed, ask for a name and create a new one |
| `npm run db:migrate -- --name add_something` | Same, with the migration name given up front |
| `npm run db:migrate -- --create-only --name x` | Create the SQL without applying it, so you can review/edit it first |
| `npm run db:deploy` | Prod/CI: apply pending migrations only (never creates any) |
| `npx prisma migrate status` | Which migrations are applied / pending |
| `npx prisma generate` | Regenerate the client into `src/generated` (runs on `npm install`; run after pulling schema changes) |
| `npx prisma format` | Format `schema.prisma` |
| `npx prisma studio` | Browse/edit data in the browser |
| `npm run seed` | Create the first ADMIN from `SEED_ADMIN_*` (safe to re-run; never modifies an existing user) |

Schema rules: every change to `schema.prisma` ships with a migration. Prefer additive changes (new nullable/defaulted columns); never edit a migration that has been merged.

Open a SQL shell in the Docker database:

```bash
docker compose exec db psql -U thirdeye -d thirdeye         # dev data
docker compose exec db psql -U thirdeye -d thirdeye_test    # test data
```

Reset the dev database (**destroys all dev data**):

```bash
npx prisma migrate reset     # drops, re-applies migrations; re-run `npm run seed` afterwards
```

## Docker

| Command | What it does |
|---|---|
| `docker compose up -d --build` | Build and start everything |
| `docker compose ps` | Container status and health |
| `docker compose logs -f api` | Follow API logs (includes the `audit` JSON lines) |
| `docker compose logs -f db` | Follow Postgres logs |
| `docker compose exec api node dist/seed.js` | Seed the first ADMIN inside the container |
| `docker compose restart api` | Restart the API only |
| `docker compose down` | Stop and remove containers (**keeps** the database volume) |
| `docker compose down -v` | Stop and **wipe** the database volume. Do this once if the volume predates `docker/postgres-init` and you need the `thirdeye_test` DB |

The API container applies pending migrations on start (`prisma migrate deploy`).

## API docs (Swagger / OpenAPI)

| URL | What |
|---|---|
| `http://localhost:$PORT/api/docs` | Swagger UI: every endpoint, who may call it, request/response shapes. Log in via `POST /auth/login`, click **Authorize**, paste the `accessToken` |
| `http://localhost:$PORT/api/docs-json` | Raw OpenAPI JSON (feed it to a client generator such as `openapi-typescript`) |

On by default outside production; off in production unless `ENABLE_SWAGGER=true` (the Docker stack runs as production, `.env.example` turns it on for dev).
DTO schemas (fields, min/max lengths, enums) are inferred from the `class-validator` DTOs at build time by the Nest CLI swagger plugin (`nest-cli.json`), so
**run `npm run build` / `start:dev` through the Nest CLI** (not raw `tsc`) or the schemas will be empty. Response shapes are written by hand in `src/swagger-schemas.ts`.
Refresh/logout read an httpOnly cookie, so try those from the app, not from the Swagger page.

## Trying the API by hand

Replace `$PORT`. Tokens go in the `Authorization` header; the refresh token is an httpOnly cookie.

```bash
# health
curl -s localhost:$PORT/api/health

# log in as the seeded admin (use -c to save the refresh cookie)
curl -s -c /tmp/jar -X POST localhost:$PORT/api/auth/login \
  -H 'content-type: application/json' \
  -d '{"email":"admin@thirdeye.local","password":"<SEED_ADMIN_PASSWORD>"}'

# call a protected route
curl -s localhost:$PORT/api/users/me -H "authorization: Bearer <accessToken>"

# get a new access token from the cookie. Over plain http this only works against the host-run app
# (npm run start:dev): in the Docker stack NODE_ENV=production makes the cookie Secure, so curl won't resend it
curl -s -b /tmp/jar -c /tmp/jar -X POST localhost:$PORT/api/auth/refresh

# admin creates an HR manager with a temporary password
curl -s -X POST localhost:$PORT/api/users -H "authorization: Bearer <adminToken>" -H 'content-type: application/json' \
  -d '{"email":"hr@example.com","name":"HR","password":"a-temporary-pass-123","role":"HR_MANAGER"}'

# anyone can sign up as COMPANY / PROJECT_MANAGER / SALES_PROMOTER
curl -s -X POST localhost:$PORT/api/auth/register -H 'content-type: application/json' \
  -d '{"email":"pm@example.com","name":"Pam","password":"a-long-password-123","role":"PROJECT_MANAGER"}'

# HR lists applicants, then hires one
curl -s "localhost:$PORT/api/users?hired=false" -H "authorization: Bearer <hrToken>"
curl -s -X PATCH localhost:$PORT/api/users/<id>/hire -H "authorization: Bearer <hrToken>"
```

All endpoints and who may call them: [AUTH.md](AUTH.md#endpoints-today).

## Useful one-liners

```bash
# generate a JWT_SECRET
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"

# watch only the auth audit trail while the API runs in Docker
docker compose logs -f api | grep '"event"'

# which process is using a port (when the API says EADDRINUSE)
lsof -iTCP:3000 -sTCP:LISTEN
```

## Troubleshooting

| Symptom | Fix |
|---|---|
| `npm install` fails with `Cannot read properties of null (reading 'edgesOut')` | You are on npm 10. `npm i -g npm@11` (or prefix commands with `npx npm@11`) |
| `Missing required env var JWT_SECRET` / `JWT_SECRET must be at least 32 characters` | Set it in `.env` (see the generator above) |
| `Cannot find module '.../generated/prisma/client.js'` | `npx prisma generate` |
| Prisma `P1001` / connection refused | `docker compose up -d db`, check `DATABASE_URL` uses port `5434` |
| `database "thirdeye_test" does not exist` | The DB volume predates the init script: `docker compose down -v && docker compose up -d db` (wipes dev data) |
| `EADDRINUSE` | Another process owns the port: change `PORT` in `.env` or stop it (`lsof` one-liner above) |
| Every token suddenly gets 401 | `JWT_SECRET` changed: clients must refresh or log in again |
| e2e tests wiped my data | They only touch `thirdeye_test` (from `.env.test`). Check `.env.test` points there, never at a real DB |
| Swagger shows empty request schemas | The build bypassed the Nest CLI plugin. Use `npm run build` / `npm run start:dev` |
| `/api/docs` is 404 | Swagger is off in production: set `ENABLE_SWAGGER=true` |
| Type errors about `import type` in decorated signatures | Types used in controller parameter positions need `import type` (ESM + decorator metadata) |

## Related docs

* [../README.md](../README.md): overview and quick start
* [AUTH.md](AUTH.md): authentication, authorization, roles, how to add endpoints/roles
* [../AGENTS.md](../AGENTS.md): rules for AI assistants and contributors
