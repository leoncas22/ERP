# ADR-005 — Background processing: PostgreSQL job queue as transactional outbox

| Field | Value |
|---|---|
| Status | **Proposed** (2026-12-16) |
| Deciders | Product Owner (approval); Product Architect (proposal) |
| Related | [08 §9](../08-system-architecture.md#9-transaction-and-integration-boundaries) |

## Context
Heavy or external work must run in the background (NFR-PERF-03): exports, imports, notifications, reservation expiry, support-session expiry, integrity checks, the secret scan, reporting refresh, backorder allocation and orphan cleanup. Jobs must be retry-safe (NFR-REL-03), respect tenant context and re-check permissions (SY-01…05), and be quota-limited per tenant (NFR-PERF-07). A side effect must never be lost or duplicated relative to the business change that caused it.

## Problem
How do we trigger and run background work reliably, without a dual-write problem between the database and a queue, and without adding infrastructure the scale does not need?

## Options considered
1. **External message broker** (RabbitMQ, Kafka or Redis-based queues) with a separate outbox table and relay.
2. **PostgreSQL-backed job queue** where jobs are enqueued **inside the business transaction** (the queue table is the outbox).
3. **In-process timers and fire-and-forget calls** in the API.

## Decision
**Option 2**, using a PostgreSQL-backed job library. **Graphile Worker** is recommended because it supports adding jobs from SQL within the caller's transaction, retries with exponential backoff, job keys (deduplication), named serial queues and cron. **pg-boss** is the alternative; its in-transaction enqueue option is a recent addition, so the version must be confirmed in 12. Jobs run only in the worker process.

Handlers:
- are idempotent and execute in a tenant-scoped transaction;
- re-check permissions for user-initiated jobs;
- run as named service identities for system jobs, with an allow-list of permitted state changes (SY-04);
- obey suspended-tenant rules (SY-05).

Failed jobs are retained after max attempts and raise alerts.

## Rationale
- **No dual write.** The job row commits or rolls back with the business change, so no separate outbox relay is needed.
- **No new infrastructure.** No broker to run, secure, back up and monitor (K-04).
- **Ample throughput** for the targets (to be verified by load test).
- **Why not Option 3:** it loses work on restart and violates NFR-REL-03.

## Consequences
- **Positive:** atomic side-effect recording; one backup covers queue state; simple local development.
- **Negative:** queue load shares the database (08 AR-06); delivery is at-least-once, so handlers must be idempotent; very high event fan-out would eventually justify a broker (a documented scale step, not planned).
- **Follow-ups:** per-tenant quotas for heavy job types; an operator view for failed jobs; metrics for queue depth and failures (NFR-MNT-02).

## Related requirements
NFR-PERF-03, NFR-PERF-07, NFR-REL-02, NFR-REL-03, NFR-MNT-02, BR-REL-02, SY-01…05, FR-RPT-03, FR-MDM-08, FR-SAL-05, FR-SAL-07, FR-TEN-07, FR-NOTIF-01…07, FR-AUD-09; workflows W-ALLOC, W12; UX-FDB-07.

## Addendum (2026-12-18): shared queue approved for the MVP (PD-05)
After the P0.3 review the PO approved the shared Graphile Worker queue tables, which carry no tenant RLS, for the MVP. The conditions are binding for every job type:
1. **Minimal payloads:** identifiers only, schema-validated, with no business data or secrets.
2. **Tenant revalidation:** the stored tenant is checked again when the job runs.
3. **Tenant-scoped execution:** the handler runs inside `withTenantTransaction`.

See [strategy §8.3](../delivery-phase-strategy.md) and [09 §5.5](../09-database-design.md).
