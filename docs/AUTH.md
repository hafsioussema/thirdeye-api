# Authentication & Authorization

> **Read this before adding or changing any endpoint.** It explains how callers are identified (authentication),
> how their permissions are decided (authorization), how accounts are created and hired, and what you must do for every new route.

## TL;DR

```
Request ──► ThrottlerGuard ──► AuthGuard ──► RolesGuard ──► ValidationPipe ──► Controller ──► Service ──► DB
            (rate limit)       WHO are you?   1. role allowed?  (DTO whitelist)                 (scope / ownership
                               (JWT+session)  2. account state                                   enforced in the query)
                                              OK? (hired, password)
```

* All three guards are **global** (registered in `src/app.module.ts`). You never add them to a controller.
* Routes are **closed by default**. Every route must declare exactly one of
  `@Public()`, `@AnyRole()`, or `@Roles(Role.X, ...)`. A route with none of them returns **403 for everyone**.
* Accounts in a **restricted state** (unhired staff, temporary password) are blocked from every route unless it carries `@AllowRestricted()`.
* The caller's identity comes from the token, **never from the request body or URL**.

## Roles and who creates whom

One role per user, the `Role` enum in `prisma/schema.prisma` (import from `src/generated/prisma/enums.js`).

| Role | Enum | How the account is created | Starts as |
|---|---|---|---|
| Admin | `ADMIN` | `npm run seed` (first one), then another Admin via `POST /users` | active, **must change temp password** |
| Hypermarket | `HYPERMARKET` | Admin via `POST /users` | active, **must change temp password** |
| HR Manager | `HR_MANAGER` | Admin via `POST /users` | active, **must change temp password** |
| Company | `COMPANY` | **Self sign-up** `POST /auth/register` | active immediately |
| Project Manager | `PROJECT_MANAGER` | **Self sign-up** `POST /auth/register` | **applicant** until hired by an HR Manager |
| Sales Promoter | `SALES_PROMOTER` | **Self sign-up** `POST /auth/register` | **applicant** until hired by an HR Manager |

The lists live in `src/auth/roles.ts` (`SELF_SIGNUP_ROLES`, `ADMIN_CREATABLE_ROLES`, `STAFF_ROLES`). Change them there, nowhere else.

### Account lifecycle

```
PM / SP:   register ─► APPLICANT ──(HR_MANAGER: PATCH /users/:id/hire)──► HIRED
                        can: log in, GET /users/me, PATCH /users/me/profile (skills, phone, bio), change password, log out
                        cannot: anything else (403 NOT_HIRED)       can now: their @Roles routes

Admin-created:   POST /users (temp password) ─► mustChangePassword ──(POST /auth/change-password)──► normal
                        can: GET /users/me, change password, log out
                        cannot: anything else (403 PASSWORD_CHANGE_REQUIRED)

Any user:        deactivate (ADMIN, or HR for PM/SP) ─► sessions deleted, immediate 401, cannot log in
```

Hiring takes effect on the user's **next request**, no re-login (state is read from the DB each time).

## Endpoints today

Base path `/api`. Anything not `@Public` needs `Authorization: Bearer <accessToken>`.

| Method & path | Access | What it does |
|---|---|---|
| `GET /health` | public | Liveness + DB check |
| `POST /auth/register` | public (5/min/IP) | `{email,name,password,role}` with `role` ∈ COMPANY / PROJECT_MANAGER / SALES_PROMOTER. Logs the user in (same response as login) |
| `POST /auth/login` | public (10/min/IP) | `{email,password}` → `{accessToken, expiresIn, user}` + refresh cookie |
| `POST /auth/refresh` | public (cookie) | Rotates the refresh cookie, returns a new access token |
| `POST /auth/logout` | public (cookie) | Deletes this device's session, clears cookie. Idempotent |
| `POST /auth/logout-all` | any role, allowed while restricted | Deletes all of the user's sessions |
| `POST /auth/change-password` | any role, allowed while restricted | `{currentPassword,newPassword}`; clears `mustChangePassword`, signs out all *other* devices |
| `GET /users/me` | any role, allowed while restricted | The caller's profile (incl. `hiredAt`, `mustChangePassword`) |
| `PATCH /users/me/profile` | `PROJECT_MANAGER`, `SALES_PROMOTER`, allowed while restricted | Edit own `name`, `phone`, `bio`, `skills` only |
| `GET /users?role=&hired=` | `ADMIN` (everyone), `HR_MANAGER` (PM/SP only) | List users (max 100). `hired=false` = applicants |
| `POST /users` | `ADMIN` | Create `ADMIN` / `HYPERMARKET` / `HR_MANAGER` with a temporary password |
| `PATCH /users/:id/hire` | `HR_MANAGER` | Hire an applicant PM/SP |
| `PATCH /users/:id/deactivate` | `ADMIN` (anyone but self), `HR_MANAGER` (PM/SP only) | Disable the account and kill its sessions |

## How authentication works

Two credentials, deliberately different:

| | Access token | Refresh token |
|---|---|---|
| Form | JWT (HS256) | 32 random bytes, opaque |
| Lifetime | 15 min (`ACCESS_TTL_SECONDS`) | 7 days idle (sliding) / 30 days absolute |
| Where the client keeps it | **In memory** (a JS variable) | **httpOnly cookie** `refresh_token`, `Path=/api/auth`, `SameSite=Strict` |
| Sent as | `Authorization: Bearer …` | automatically by the browser, only to `/api/auth/*` |
| Server stores | nothing | `sha256(token)` in the `Session` table |

**Access JWT claims:** `sub` (user id), `sid` (session id), `iss`, `aud`, `iat`, `exp`. **No role in the token.**
The token is only a pointer to a session.

**On every authenticated request** (`src/auth/auth.guard.ts`):
1. Verify signature (HS256 only), `iss`, `aud`, `exp`.
2. Load the `Session` + `User` from the DB. Reject if the session is gone/expired, doesn't belong to `sub`, or the user is inactive.
3. Attach `request.user` (the `Principal`: `id, email, role, sessionId, isHired, mustChangePassword`) from the **current** DB row.

Consequences (all intentional; one indexed DB read per request is the price):
* Logout, `logout-all`, deactivation and password change take effect **immediately**, not after the 15-minute token expiry.
* Role changes, hiring and "must change password" apply to tokens already issued.

### Flows

**Register** → create user (role allowlist) → run the normal login flow → tokens + cookie.

**Login** → verify password (scrypt) → create `Session` (hash of a fresh refresh token) → return access token, set cookie.
Wrong email, wrong password, locked and inactive accounts all return the **same** `401 Invalid credentials` and take the same time.
5 consecutive failures lock the account for 15 minutes (per account, in addition to the per-IP rate limit).

**Refresh** → look up the cookie's hash → rotate (new token, old hash kept as `prevTokenHash`) → new access token.
If a token that was **already rotated** is presented again, the session is deleted (`refresh.reuse_detected`): either the
cookie was stolen or the client raced itself. The user simply has to log in again.

**Logout** → delete the session row (not just the cookie).

### Frontend contract (PWA)

```ts
// every API call
fetch(`${API}/api/...`, { credentials: 'include', headers: { Authorization: `Bearer ${accessToken}` } });

// on app start AND on any 401: try to get a fresh access token once
const r = await fetch(`${API}/api/auth/refresh`, { method: 'POST', credentials: 'include' });
if (r.ok) accessToken = (await r.json()).accessToken; else redirectToLogin();
```
* Keep the access token in memory only. Never in `localStorage`, never in a URL.
* Make **one** refresh at a time (queue concurrent 401s behind a single refresh promise). Two parallel refreshes with the
  same cookie look like token reuse and end the session.
* The login/register/refresh response has `user: { id, email, name, role, hiredAt, mustChangePassword }`. Use it to route:
  `mustChangePassword` → force the change-password screen; PM/SP with `hiredAt === null` → profile/"waiting for HR" screen.
  This is UI only; the server enforces everything again.
* A `403` with `body.code === 'PASSWORD_CHANGE_REQUIRED'` or `'NOT_HIRED'` means the account state changed (e.g. HR just
  hired/deactivated them): re-fetch `GET /users/me` and re-route. A `403` without a `code` means "your role can't do this".

## How authorization works

Three layers. Use all of them.

### 1. Role check (coarse) – `src/auth/roles.guard.ts`

Declared on the route with a decorator from `src/auth/decorators.ts`:

```ts
@Public()                       // no login needed (login, register, refresh, health…)
@AnyRole()                      // any logged-in user
@Roles(Role.HR_MANAGER)         // only these roles; list several to allow several
@Roles(Role.COMPANY, Role.HYPERMARKET)
```
Method-level decorators override class-level ones. Put `@Roles` on the class for a whole controller and override per method if needed.

### 2. Account-state check – same guard

After the role matches, the guard rejects restricted accounts **unless** the route has `@AllowRestricted()`:

| State | Who | Response |
|---|---|---|
| `mustChangePassword` | admin-created users until they change the password | `403 { code: 'PASSWORD_CHANGE_REQUIRED' }` |
| not hired | `PROJECT_MANAGER` / `SALES_PROMOTER` with `hiredAt = null` | `403 { code: 'NOT_HIRED' }` |

**Default for new routes is blocked.** Add `@AllowRestricted()` only to *self-service* routes (own profile, change password, logout).
Never to business routes, and never to routes that read other people's data.

### 3. Scope / ownership (fine) – in the service / query

A role says *what kind of thing* you may do, not *which rows*. Rules:

* Get the caller with `@CurrentUser() user: Principal`. **Never** accept `userId`, `companyId`, `role`… from the body/query to decide scope.
* Put the scope **in the query**, so a forgotten `if` can't leak data. The reference implementation is
  `UsersService.scopeFor(actor)` in `src/users/users.service.ts`: ADMIN sees everyone, HR_MANAGER only PM/SP. It is combined with
  user-supplied filters using `AND: [scope, filters]`, **never spread** (`{...scope, ...filters}` would let `?role=ADMIN` override the scope).
  ```ts
  // good: a row outside your scope simply doesn't exist for you
  const target = await prisma.user.findFirst({ where: { AND: [{ id }, this.scopeFor(actor)] } });
  if (!target) throw new NotFoundException();   // 404, not 403: don't reveal it exists
  ```
  ```ts
  // bad: route guard passed, so everything is trusted
  const target = await prisma.user.findUnique({ where: { id: body.id } });
  ```
* When an organisation concept arrives (Hypermarket / Company as tenants): add a non-null `orgId` to `User` and to every
  tenant-owned table, put `orgId` on `Principal` (`auth.guard.ts`), and filter every query by it.
  Consider Postgres Row-Level Security as the safety net.
* Cross-scope actions (Admin acting on anyone) are explicit `@Roles` routes and must call `audit(...)`.

## Adding things

> **Swagger:** every new route needs `@ApiOperation({ summary, description })` stating who may call it, plus `@ApiBearerAuth()` (class level on controllers that need a token).
> Request DTO schemas are generated automatically from the `class-validator` decorators; write response shapes in `src/swagger-schemas.ts`. UI at `/api/docs`.

### A new endpoint
1. Pick the decorator (`@Roles(...)` unless it really is public). Forgetting = 403, and a test should catch it.
2. Take input through a DTO class (`class-validator`). Unknown properties are **rejected** (`whitelist` + `forbidNonWhitelisted`).
3. Scope data by `user.id` / tenant / `scopeFor` in the query.
4. Never return raw `User` rows: use `PUBLIC_USER_SELECT` (`src/users/public-user.ts`).
5. Add a test in `test/*.e2e-spec.ts` for an allowed role, a forbidden role, **and an unhired PM/SP** (should get `NOT_HIRED`).

```ts
@Controller('promotions')
export class PromotionsController {
  // PM/SP routes are automatically unavailable to applicants until HR hires them
  @Roles(Role.SALES_PROMOTER, Role.PROJECT_MANAGER) @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: Principal) {
    return this.promotions.getOwned(id, user);   // service filters by user
  }
}
```

### A new role
1. Add it to `enum Role` in `prisma/schema.prisma`; `npm run db:migrate -- --name add_role_x`.
2. Decide how it is created and add it to the right list in `src/auth/roles.ts` (`SELF_SIGNUP_ROLES`, `ADMIN_CREATABLE_ROLES`, `STAFF_ROLES` if it needs hiring). If it fits none, it can't be created yet.
3. Grant it routes by adding it to the relevant `@Roles(...)`. Update the tables above and the e2e tests.

### Changing a user's role / status
Update the DB row (`isActive`, `role`, `hiredAt`); it applies on the user's next request. To force logout also delete their `Session` rows (`deactivate` already does).

## Security decisions

| Topic | Decision | Why |
|---|---|---|
| Password hashing | `scrypt` (Node stdlib), N=2^16 r=8 p=2, params stored in the hash | No native dependency; parameters can be raised later |
| Password policy | 12–128 chars (`src/auth/dto/auth.dto.ts`) | Length over complexity; max bounds hashing cost |
| Sign-up | Role allowlist in the DTO (`@IsIn(SELF_SIGNUP_ROLES)`) | A request can't register itself as ADMIN/HR/HYPERMARKET |
| Temporary passwords | Admin sets one, `mustChangePassword` blocks everything else until changed | No email service yet; the admin shouldn't know the final password |
| Hiring | `hiredAt` set only by HR via an atomic `UPDATE … WHERE hiredAt IS NULL` | No role self-promotion; no double hire |
| Login errors | One generic 401 + constant-time dummy hash | No account enumeration |
| Brute force | 10 logins/min/IP, 5 registers/min/IP, 5 failures ⇒ 15-min account lock | Stuffing is distributed across IPs, so per-account too |
| Refresh storage | Only `sha256(token)` in DB | A DB leak doesn't leak usable tokens |
| Refresh rotation | One-time use + reuse detection | Detects stolen cookies |
| Session lifetime | Sliding 7d, absolute 30d | A session can't live forever |
| CSRF | `SameSite=Strict` cookie scoped to `/api/auth`, CORS allowlist with credentials | The only cookie-authenticated endpoints are refresh/logout, which an attacker can trigger but not read or exploit. Access tokens are headers, immune to CSRF |
| Cross-site frontend | Set `COOKIE_SAMESITE=none` (forces `Secure`/HTTPS) and keep `CORS_ORIGINS` exact | Only if the PWA and API are on different sites |
| Mass assignment | DTO whitelist + `forbidNonWhitelisted` | A body can't smuggle `role`, `hiredAt`, `isActive`… |
| Secrets | `JWT_SECRET` ≥ 32 chars, validated at boot (`src/env.ts`) | App refuses to start with a weak/missing secret |
| JWT validation | algorithm pinned to HS256, `iss` + `aud` checked | No `alg: none` / token-for-another-service attacks |

## Audit log

Every auth decision logs one JSON line via `audit(event, fields)` (`src/auth/audit.ts`), logger name `audit`:

`user.registered` · `user.created` (by admin) · `user.hired` · `user.deactivated` · `login.success` ·
`login.failed` (reason: `unknown_user`/`bad_password`/`locked_or_inactive`) · `login.locked` · `refresh.success` ·
`refresh.reuse_detected` · `refresh.denied` · `logout` · `logout.all` · `password.changed` · `password.change_failed` ·
`authn.denied` (401: `missing_token`/`invalid_token`/`session_invalid`) ·
`authz.denied` (403: `role_not_allowed`/`route_has_no_rule`/`not_hired`/`password_change_required`).

Add `audit(...)` to any new privileged action. Passwords, tokens and hashes are never logged.

## Configuration

See `.env.example`. Auth-relevant: `JWT_SECRET` (required), `ACCESS_TTL_SECONDS` (900), `REFRESH_IDLE_DAYS` (7),
`REFRESH_ABSOLUTE_DAYS` (30), `CORS_ORIGINS`, `COOKIE_SAMESITE`, `TRUST_PROXY` (set to the number of proxies in front of the
API, otherwise rate limiting and logs see the proxy's IP). `SEED_ADMIN_*` are used only by `npm run seed` to create the first Admin.
Rotating `JWT_SECRET` invalidates all access tokens (clients silently refresh); refresh tokens survive.

## Testing

`npm run test:e2e` runs `test/auth.e2e-spec.ts` against the throwaway `thirdeye_test` database (needs `docker compose up -d db`).
It covers login, lockout, forged tokens, refresh rotation + replay, immediate revocation, password change, self sign-up
(allowlist, mass assignment, duplicates), applicant gating and hiring, admin-created accounts and temporary passwords, and
role scoping (HR can't see or touch non-staff, filters can't widen scope). A small `ProbeController` in that file stands in for
a future PM/SP business route. `npm test` runs unit tests (fail-closed `RolesGuard`, restricted-account rules).

## Assumptions & limits

* **Company sign-up is instant**, with no Admin approval and no email verification. Anyone can create a Company account.
* **Sign-up reveals which emails exist** (`409 Email already in use`). Fixing that needs email verification.
* **Admins can create other Admins**; an Admin cannot deactivate themselves.
* Only HR hires; Admin cannot (by design: "hired by HR Manager"). There is no "un-hire": deactivate instead.
* No password-reset-by-email or MFA yet (needs an email provider). A forgotten *temporary* password means the Admin must create the account again (or an Admin password-reset endpoint is added).
* Per-role permissions beyond the user endpoints don't exist yet because there are no domain modules; this system is ready for them.
* One role per user. No tenant/organisation column yet (see layer 3 above).
* Concurrent refreshes with one cookie end the session by design; the frontend must serialize refreshes.
* `GET /users` is capped at 100 rows; add cursor pagination when needed.

## File map

| File | Purpose |
|---|---|
| `src/auth/auth.guard.ts` | Authentication guard (JWT + session lookup) |
| `src/auth/roles.guard.ts` | Role + account-state authorization guard (fail-closed) |
| `src/auth/decorators.ts` | `@Public`, `@Roles`, `@AnyRole`, `@AllowRestricted`, `@CurrentUser`, `Principal` |
| `src/auth/roles.ts` | Who can sign up / be created by Admin / needs hiring |
| `src/auth/auth.service.ts` | Register, login, refresh rotation, logout, lockout, password change |
| `src/auth/auth.controller.ts` | `/auth/*` endpoints, refresh-cookie handling |
| `src/auth/password.ts` | scrypt hash/verify |
| `src/auth/audit.ts` | Structured audit logging |
| `src/users/users.service.ts` | User creation, hiring, deactivation, profile, `scopeFor` (the scope rule) |
| `src/users/users.controller.ts` | The first RBAC consumer; copy its style |
| `src/app.module.ts` | Registers the global guards (order matters) |
| `src/app.setup.ts` | Helmet, cookies, CORS, validation pipe, Swagger (shared with tests) |
| `src/swagger.ts`, `src/swagger-schemas.ts` | OpenAPI setup (`/api/docs`) and hand-written response schemas |
| `src/env.ts` | Validated configuration |
| `src/seed.ts` | Creates the first Admin |
| `prisma/schema.prisma` | `Role`, `User`, `Session` |
