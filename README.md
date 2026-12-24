# STOCKWISE

Multi-tenant, multi-company enterprise business management for Indonesia: inventory, procure-to-pay and order-to-cash. This is a **portfolio reference implementation** that demonstrates enterprise patterns. It is **not certified tax-compliance software**.

> **Status: P0.1–P0.4 and P0.5a–P0.5d complete and approved** (repository and app shell; database roles, migrations, tenant context and row-level security; API runtime, localization, jobs and audit writer; authentication, sessions and MFA; role-based access control and organization units; organization management; users, invitations, role administration and email; password reset and security emails). The rest of P0.5 follows the [P0.5 plan](docs/phase-reports/P0.5-plan.md).
> P0.4 added sign-in with server-side sessions, TOTP two-step verification with recovery codes, tenant selection and CSRF protection ([P0.4 report](docs/phase-reports/P0.4-report.md)). P0.5a added the predefined roles with company, branch and warehouse scopes ([P0.5a report](docs/phase-reports/P0.5a-report.md)). P0.5b adds management of companies, branches, business units, warehouses and tax locations, company settings with NPWP, NITKU and NIB, and document numbering. P0.5c adds user administration: email invitations, role changes, disabling users and MFA for everyone. P0.5d adds password reset by emailed link and security emails. P0.5e (awaiting review) adds platform administration: creating and suspending tenants, changing a person's sign-in address, and the platform audit trail. There are no business transactions yet. Each phase starts only after explicit Product Owner approval. See [docs/delivery-phase-strategy.md](docs/delivery-phase-strategy.md).

## Stack

| Layer    | Choice                                                                                                                        |
| -------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Frontend | React 19, TypeScript, Vite, Tailwind CSS 4 (monochrome tokens only)                                                           |
| Backend  | Node.js 22, TypeScript, Fastify 5, Zod, pino, i18next, Luxon, Graphile Worker (jobs)                                          |
| Database | PostgreSQL 18, Kysely + node-postgres                                                                                         |
| Tooling  | npm workspaces, ESLint (typescript-eslint), Prettier, Vitest                                                                  |
| Local    | Docker Compose: `db`, `migrate` (one-shot roles + migrations), `api`, `worker`, `mailpit` (local mail catcher), `web` (Caddy) |

The architecture decisions are recorded in [docs/08-system-architecture.md](docs/08-system-architecture.md) and [docs/architecture-decisions/](docs/architecture-decisions/README.md).

## Repository layout

```text
apps/api/        Fastify API (src/server.ts) and background worker (src/worker.ts), one image
  migrations/    Versioned, forward-only SQL migrations (run as app_owner)
  src/db/        Role bootstrap, migrator, job schema, tenant context (withTenantTransaction), runtime-role self-check
  src/audit/     Audit writer, security events, allow-list policies, pre-persistence redaction
  src/iam/       Authentication: passwords, sessions, TOTP MFA, recovery codes, rate limits, CSRF, auth routes
  src/platform/  Platform administration: tenant provisioning, suspension, platform audit view
  src/dev/       Development-only demo seed (refuses to run in production)
  src/jobs/      Job definitions, transactional enqueue, worker task runtime
  src/kernel/    Classification catalog, logging, errors, validation, company clock, identities
  src/i18n/      Server messages in English and Bahasa Indonesia
apps/web/        React SPA: sign-in and MFA screens, tenant picker, administration, platform console, EN/ID
infra/caddy/     Caddyfile for the Compose web container
scripts/         check-monochrome.mjs (design-system guard), secret-scan.mjs
docs/            Approved planning deliverables (PRD, requirements, architecture, phase strategy)
.github/         CI workflow (format, lint, monochrome, typecheck, tests with PostgreSQL, build, secret scan)
```

## Quick start with Docker Compose

```bash
cp .env.example .env          # set POSTGRES_PASSWORD, the three DB_*_PASSWORD values and MFA_ENCRYPTION_KEYS
docker compose up --build
```

Then open <http://localhost:8080>. You see the sign-in screen. New accounts are created by invitation; for local development, create demo accounts with the seed (below) and invite people from **Administration › Users**. Emails go to Mailpit at <http://localhost:8025> and never leave your machine. After sign-in the status screen shows **API: Operational** and **Database: Connected**. The **EN | ID** switch changes the language immediately and, when signed in, is saved on the account.

### Demo accounts (development only)

```bash
# needs DATABASE_URL (app_runtime), DATABASE_PLATFORM_URL (app_platform), the migration
# connection (DATABASE_MIGRATION_URL) and SEED_PASSWORD in .env
npm run dev:seed -w apps/api
```

This creates two tenants (`DEMO`, `DEMO-2`), each with a company, its Head Office branch and warehouses, and three accounts that sign in with `SEED_PASSWORD`: `owner@demo.stockwise.test` (Tenant Owner of `DEMO`) and `owner2@demo.stockwise.test` (Tenant Owner of `DEMO-2`), who must set up two-step verification at first sign-in, and `staff@demo.stockwise.test` (Warehouse Staff at `WH-JKT` in `DEMO`, Sales Staff for company `CVCS` in `DEMO-2`: chooses a tenant after sign-in). The **Organization** page shows each account's roles and the units they can see. Owners also see **Organization setup**, where companies and their units, settings, tax locations and numbering are managed. Running the seed again changes nothing. The seed refuses to run when `NODE_ENV=production`.

The seed also creates three platform operators, `operator1@platform.stockwise.test` to `operator3@platform.stockwise.test`. An operator signs in on the same screen, must set up two-step verification, and then sees the **platform console** instead of a tenant.

### The first platform operator

Platform operators create tenants, suspend and reactivate them, change a person's sign-in address and read the platform audit trail. They cannot open tenant data. No request to the API can create an operator: it takes the migration credential, and it is recorded in the platform audit trail.

```bash
# Docker Compose
docker compose run --rm migrate node apps/api/dist/db/cli.js operator --email you@example.com --name "Your Name"
# on the host
npm run platform:operator -- --email you@example.com --name "Your Name"
```

The command prints no password. The new operator chooses one with **Forgot your password?** on the sign-in page and sets up two-step verification at the first sign-in. The address must not belong to a tenant user.

- API through the web container: `http://localhost:8080/api/v1/health`, `http://localhost:8080/api/v1/ready`
- PostgreSQL is published on `127.0.0.1:${POSTGRES_HOST_PORT:-5432}` for local tools only.
- Clean restart: `docker compose down -v && docker compose up --build`. The `-v` flag removes the database volume.
- Compose puts Caddy on a dedicated `edge` network at a fixed address (`172.31.250.2`), and the API trusts forwarded client IPs only from that address. Override `EDGE_SUBNET`, `EDGE_DYNAMIC_RANGE`, `EDGE_GATEWAY` and `EDGE_PROXY_IP` if the subnet collides with yours.

## Running on the host (without Docker)

Requires Node.js ≥ 22.18 and a PostgreSQL ≥ 15 you can connect to.

```bash
npm ci
cp .env.example .env          # set DATABASE_ADMIN_URL, the DB_*_PASSWORD values, DATABASE_URL (app_runtime)
                              # and DATABASE_PLATFORM_URL (app_platform)
npm run db:setup              # create roles and apply migrations
npm run dev:api               # http://localhost:3000/api/v1/health
npm run dev:worker            # background jobs (Graphile Worker)
npm run dev:web               # http://localhost:5173 (proxies /api to the API)
```

`DATABASE_URL` (API and worker) must use `app_runtime`. Migrations use `app_owner` through `DATABASE_MIGRATION_URL` (or `DATABASE_ADMIN_URL` + `DB_OWNER_PASSWORD`). `DATABASE_PLATFORM_URL` (API only) must use `app_platform`; it serves platform administration and nothing else. The API and the worker refuse to start when a connection uses the wrong role, an owner role or a superuser.

## Health endpoints

| Endpoint             | Meaning                                                     | Codes                     |
| -------------------- | ----------------------------------------------------------- | ------------------------- |
| `GET /api/v1/health` | Liveness: the process is serving. Never touches the DB      | 200                       |
| `GET /api/v1/ready`  | Readiness: PostgreSQL answers `select 1` within the timeout | 200 ready / 503 not ready |

Responses never include connection strings or driver error text. Failures are logged server-side.

## API runtime conventions

- Every response carries a server-generated `X-Correlation-Id`; the same id is in the logs (`correlationId`) and in audit records.
- Errors use one envelope: `{ "error": { "code", "message", "correlationId", "fields"? } }`. Codes come from the requirements catalog (03 §2); messages follow `Accept-Language` (English default, Bahasa Indonesia); 5xx responses never contain internals; validation errors list field paths and codes, never the rejected values.
- Logs are JSON (pino). Credential-named keys, Authorization/Cookie headers and credential-shaped text are redacted using the same classification catalog as the audit writer.
- Business dates are computed in the company timezone (Asia/Jakarta default; Asia/Makassar, Asia/Jayapura supported); instants are stored in UTC.

## Background jobs and audit

- Jobs run in the `worker` service (Graphile Worker) as `app_runtime`. A tenant job is enqueued inside the business transaction, carries identifiers only, and runs in its own tenant transaction under the service identity `system:job-runtime` (with "on behalf of" the initiating user). Failed jobs retry with exponential backoff up to their attempt limit.
- Audit records (`audit.audit_events`) are written in the same transaction as the change, are append-only (no role can update or delete them), and contain only allow-listed, classified and redacted values: SECRET values are never stored, RESTRICTED identifiers are masked. Authentication events go to `audit.security_events` under the same rules. The audit UI arrives in P0.5.

## Authentication and sessions

Details: [ADR-006](docs/architecture-decisions/ADR-006-authentication-and-sessions.md) and [docs/09-database-design.md](docs/09-database-design.md) §5.6–5.9. The values below are proposed and await Product Owner approval.

- Passwords: argon2id (64 MiB, 3 iterations, 4 lanes), 15–128 characters, no composition rules, screened against a small offline blocklist. Sign-in errors never say whether the account exists.
- Sessions are server-side. The browser holds two opaque tokens in `HttpOnly`, `Secure`, `SameSite=Strict`, host-only cookies; the database stores only their SHA-256 digests. Access 10 min, idle 30 min, absolute 12 h; refresh tokens rotate, and reuse of an old one revokes the session.
- Two-step verification: TOTP (any authenticator app) with 10 single-use recovery codes. It is mandatory for Tenant Owners, Tenant Administrators and platform operators. TOTP secrets are encrypted with AES-256-GCM using keys from `MFA_ENCRYPTION_KEYS` (never stored in the database).
- The tenant is chosen after sign-in and stored on the session; every tenant request re-checks the membership. The browser never supplies a trusted tenant id.
- State-changing requests need an allowed `Origin` (`APP_ORIGINS`) and the `X-Stockwise-Request` header; no CORS is granted.
- Repeated failures are rate limited per account, account+IP and IP (429 with `Retry-After`).
- Security events (sign-in, MFA, password change, session reuse) go to the append-only `audit.security_events` table, with no passwords, codes or tokens.

| Variable              | Purpose                                                                                                       |
| --------------------- | ------------------------------------------------------------------------------------------------------------- |
| `MFA_ENCRYPTION_KEYS` | `id:base64key` list (32-byte keys) for TOTP secret encryption. Required                                       |
| `MFA_ACTIVE_KEY_ID`   | Key id used for new secrets. Required                                                                         |
| `APP_ORIGINS`         | Allowed browser origins for state-changing requests. Required in production                                   |
| `TRUSTED_PROXIES`     | IPs/CIDRs whose `X-Forwarded-For` is trusted. Empty: forwarded headers are ignored. Compose sets the Caddy IP |

## Database and tenant isolation

Details: [docs/09-database-design.md](docs/09-database-design.md).

| Role           | Used by        | Can                                                                                             |
| -------------- | -------------- | ----------------------------------------------------------------------------------------------- |
| `app_owner`    | Migrations     | Owns all schemas and tables. Never used by the API                                              |
| `app_runtime`  | API and worker | Minimal DML, always subject to RLS. Not superuser, no BYPASSRLS, owns nothing                   |
| `app_platform` | API (platform) | Manages the tenant registry, writes and reads the platform audit trail. Cannot read tenant data |

- Tenant data is reachable only inside `withTenantTransaction`, which sets `app.tenant_id` **transaction-locally** (`set_config(..., true)`). Pooled connections never carry a tenant between requests.
- Every tenant-owned table has RLS **enabled and forced**. Without a tenant context, queries raise `tenant context is not set` (fail closed).
- References between tenant-owned tables use composite `(tenant_id, id)` foreign keys, so cross-tenant references are impossible.
- The API and the worker refuse to start if their database role could bypass RLS or is `app_owner`/`app_platform`. The platform connection is checked the same way and must be exactly `app_platform`.
- Migrations are forward-only SQL files, applied atomically: `npm run db:setup`, `npm run db:migrate`, `npm run db:status`.

## Quality checks

```bash
npm run verify     # format:check, lint, lint:monochrome, typecheck, test, build, secrets:scan
```

| Script                    | What it does                                                                                                                                                                                |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run format:check`    | Prettier (docs/ is excluded: approved documents are maintained by hand)                                                                                                                     |
| `npm run lint`            | ESLint with type-aware rules, zero warnings allowed                                                                                                                                         |
| `npm run lint:monochrome` | Fails on any non-monochrome colour, palette utility or gradient in the web app                                                                                                              |
| `npm run typecheck`       | `tsc --noEmit` for both apps                                                                                                                                                                |
| `npm test`                | Vitest. DB integration tests run when `TEST_DATABASE_URL` is set (an **isolated** server; the suite creates roles and a throwaway database); `REQUIRE_DB_TESTS=1` makes them mandatory (CI) |
| `npm run build`           | Production builds of the API (`tsc`) and the SPA (`vite build`)                                                                                                                             |
| `npm run secrets:scan`    | Scans every committable file for credentials and committed `.env` files                                                                                                                     |

## Design system

Monochrome only: `#FFFFFF`, `#000000` and neutral opacity of them. The default Tailwind palette is removed in [apps/web/src/styles.css](apps/web/src/styles.css), so colour utilities such as `bg-red-500` are not generated. `npm run lint:monochrome` enforces the same rule in source. The sidebar is black with white text; the selected item is a white surface with black text. State is shown by shape and text, never colour alone.

## Git

The primary branch is `main`. Commits are made after verified work. History is not force-pushed, with one exception: on 2026-12-21 the owner rewrote `main` once to remove a commit-message trailer (code unchanged; old-to-new hashes in [docs/phase-reports/commit-hash-map.md](docs/phase-reports/commit-hash-map.md)). `origin` is `https://github.com/leoncas22/ERP`; pushes are fast-forward only, apart from that one force-push.
