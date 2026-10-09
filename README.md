# thirdeye-api

NestJS + PostgreSQL (Prisma) API with JWT authentication and role-based authorization
(Admin, Hypermarket, Company, Project Manager, Sales Promoter, HR Manager).
Admins add Hypermarkets and HR Managers; Companies, Project Managers and Sales Promoters sign up themselves, and Project Managers / Sales Promoters get access once an HR Manager hires them.

**Auth/authorization guide for devs and AI assistants: [docs/AUTH.md](docs/AUTH.md)**  
**API docs (Swagger UI): `http://localhost:$PORT/api/docs`** (on outside production)  
**All commands (run, test, database, Docker, troubleshooting): [docs/COMMANDS.md](docs/COMMANDS.md)**

## Quick start (Docker)

```bash
cp .env.example .env              # then set JWT_SECRET (command is in the file) and SEED_ADMIN_* values
docker compose up -d --build      # Postgres + API on http://localhost:${PORT:-3000}/api
docker compose exec api node dist/seed.js   # create the first ADMIN
```

## Local development

Needs Node 22+ and **npm 11+** (`npm i -g npm@11`; npm 10 fails to resolve this dependency tree).

```bash
cp .env.example .env              # set JWT_SECRET, SEED_ADMIN_*
docker compose up -d db           # Postgres on localhost:5434 (+ a thirdeye_test database)
npm install                       # also generates the Prisma client
npm run db:migrate                # apply migrations (creates new ones when schema.prisma changes)
npm run seed                      # first ADMIN from SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD
npm run start:dev                 # http://localhost:${PORT}/api/health
```

| Command | Purpose |
|---|---|
| `npm test` | Unit tests |
| `npm run test:e2e` | End-to-end tests against the `thirdeye_test` DB (`docker compose up -d db` first) |
| `npm run lint` | oxlint |
| `npm run db:migrate` / `db:deploy` | Create+apply (dev) / apply only (prod) migrations |
| `docker compose down -v` | Stop and **wipe** the database volume |

The API container applies pending migrations on start (`prisma migrate deploy`).
If you created the DB volume before `docker/postgres-init` existed, recreate it (`down -v`) to get the test database.

## Layout

```
src/auth/    authentication, authorization, audit logging
src/users/   user management
src/prisma/  database client
prisma/      schema + migrations
docs/AUTH.md     how auth works and how to extend it
docs/COMMANDS.md every command for running, testing, DB and Docker
```
