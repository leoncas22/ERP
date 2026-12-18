# STOCKWISE

Multi-tenant, multi-company enterprise business management for Indonesia: inventory, procure-to-pay and order-to-cash. This is a **portfolio reference implementation** that demonstrates enterprise patterns. It is **not certified tax-compliance software**.

> **Status: P0.3 (Application runtime and core audit foundation)**, reported and awaiting Product Owner review. P0.1 (repository, tooling, app shell, dev environment) and P0.2 (database roles, migrations, tenant context, row-level security) are complete and approved.
> There is still no sign-in, no business schema and no business transaction. P0.3 adds the API runtime (correlation IDs, localized error envelope, validation, redacting logs), English and Bahasa Indonesia localization, a company-timezone clock, the Graphile Worker job runtime and the append-only audit writer with data classification ([docs/09-database-design.md](docs/09-database-design.md)). Each phase starts only after explicit Product Owner approval. See [docs/delivery-phase-strategy.md](docs/delivery-phase-strategy.md).

## Stack

| Layer    | Choice                                                                                        |
| -------- | --------------------------------------------------------------------------------------------- |
| Frontend | React 19, TypeScript, Vite, Tailwind CSS 4 (monochrome tokens only)                           |
| Backend  | Node.js 22, TypeScript, Fastify 5, Zod, pino, i18next, Luxon, Graphile Worker (jobs)          |
| Database | PostgreSQL 18, Kysely + node-postgres                                                         |
| Tooling  | npm workspaces, ESLint (typescript-eslint), Prettier, Vitest                                  |
| Local    | Docker Compose: `db`, `migrate` (one-shot roles + migrations), `api`, `worker`, `web` (Caddy) |

The architecture decisions are recorded in [docs/08-system-architecture.md](docs/08-system-architecture.md) and [docs/architecture-decisions/](docs/architecture-decisions/README.md).

## Repository layout

```text
apps/api/        Fastify API (src/server.ts) and background worker (src/worker.ts), one image
  migrations/    Versioned, forward-only SQL migrations (run as app_owner)
  src/db/        Role bootstrap, migrator, job schema, tenant context (withTenantTransaction), runtime-role self-check
  src/audit/     Audit writer, allow-list policies, pre-persistence redaction
  src/jobs/      Job definitions, transactional enqueue, worker task runtime
  src/kernel/    Classification catalog, logging, errors, validation, company clock, identities
  src/i18n/      Server messages in English and Bahasa Indonesia
apps/web/        React SPA: monochrome shell, EN/ID language switch, system-status screen
infra/caddy/     Caddyfile for the Compose web container
scripts/         check-monochrome.mjs (design-system guard), secret-scan.mjs
docs/            Approved planning deliverables (PRD, requirements, architecture, phase strategy)
.github/         CI workflow (format, lint, monochrome, typecheck, tests with PostgreSQL, build, secret scan)
```

## Quick start with Docker Compose

```bash
cp .env.example .env          # then set POSTGRES_PASSWORD and the three DB_*_PASSWORD values
docker compose up --build
```

Then open <http://localhost:8080>. The status screen shows **API: Operational** and **Database: Connected**. The **EN | ID** switch in the top bar changes the language immediately.

- API through the web container: `http://localhost:8080/api/v1/health`, `http://localhost:8080/api/v1/ready`
- PostgreSQL is published on `127.0.0.1:${POSTGRES_HOST_PORT:-5432}` for local tools only.
- Clean restart: `docker compose down -v && docker compose up --build`. The `-v` flag removes the database volume.

## Running on the host (without Docker)

Requires Node.js ≥ 22.18 and a PostgreSQL ≥ 15 you can connect to.

```bash
npm ci
cp .env.example .env          # set DATABASE_ADMIN_URL, the DB_*_PASSWORD values, and DATABASE_URL (app_runtime)
npm run db:setup              # create roles and apply migrations
npm run dev:api               # http://localhost:3000/api/v1/health
npm run dev:worker            # background jobs (Graphile Worker)
npm run dev:web               # http://localhost:5173 (proxies /api to the API)
```

`DATABASE_URL` (API and worker) must use `app_runtime`. Migrations use `app_owner` through `DATABASE_MIGRATION_URL` (or `DATABASE_ADMIN_URL` + `DB_OWNER_PASSWORD`). `app_platform` is never the application's ordinary role, and both the API and the worker refuse to start with `app_owner`, `app_platform` or a superuser.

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
- Audit records (`audit.audit_events`) are written in the same transaction as the change, are append-only (no role can update or delete them), and contain only allow-listed, classified and redacted values: SECRET values are never stored, RESTRICTED identifiers are masked. The audit UI arrives in P0.5.

## Database and tenant isolation

Details: [docs/09-database-design.md](docs/09-database-design.md).

| Role           | Used by        | Can                                                                           |
| -------------- | -------------- | ----------------------------------------------------------------------------- |
| `app_owner`    | Migrations     | Owns all schemas and tables. Never used by the API                            |
| `app_runtime`  | API and worker | Minimal DML, always subject to RLS. Not superuser, no BYPASSRLS, owns nothing |
| `app_platform` | Platform paths | Manages the tenant registry. No access to tenant-owned tables                 |

- Tenant data is reachable only inside `withTenantTransaction`, which sets `app.tenant_id` **transaction-locally** (`set_config(..., true)`). Pooled connections never carry a tenant between requests.
- Every tenant-owned table has RLS **enabled and forced**. Without a tenant context, queries raise `tenant context is not set` (fail closed).
- References between tenant-owned tables use composite `(tenant_id, id)` foreign keys, so cross-tenant references are impossible.
- The API and the worker refuse to start if their database role could bypass RLS or is `app_owner`/`app_platform`.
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

The primary branch is `main`. Commits are made after verified work. History is never force-pushed. `origin` is `https://github.com/leoncas22/ERP`; pushes are fast-forward only.
