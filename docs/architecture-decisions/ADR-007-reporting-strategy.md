# ADR-007 — Reporting strategy

| Field | Value |
|---|---|
| Status | **Proposed** (2026-12-16) |
| Deciders | Product Owner (approval); Product Architect (proposal) |
| Related | [08 §10](../08-system-architecture.md#10-reporting-architecture), [ADR-002](ADR-002-multi-tenant-isolation.md) |

## Context
Reporting must not interfere with posting (NFR-PERF-05). All lists and reports are server-side paginated (NFR-PERF-01). Dashboards show an "as of" time (FR-RPT-05). Large reports and exports run as jobs with permission re-checks, cost omission and masking (FR-RPT-03, BT-06). History is 7 years online (NFR-PERF-06). The tenant RLS backstop (ADR-002) should apply to reporting too.

## Problem
What is the simplest reporting architecture for the MVP that isolates reads from posting, preserves tenant isolation and scales to the stated targets?

## Options considered
1. Query operational tables from the API connection pool.
2. **Same database, separate reporting pool and role** with statement timeouts; module-published **security-invoker views**; **job-maintained reporting tables** (with `tenant_id` and RLS) for heavy aggregates; asynchronous exports.
3. Materialized views for aggregates.
4. Read replica.
5. Separate analytical store with ETL.

## Decision
**Option 2 for the MVP.**
- Simple reports query operational data through security-invoker views on a small, separate, read-only pool with statement timeouts.
- Aggregates (aging KPIs, dashboard figures, period summaries) come from reporting tables refreshed by jobs, with "as of" shown.
- Customer and supplier **statements** are computed live from open items (08 AI-04).
- **Materialized views are not used for tenant data**, because PostgreSQL cannot apply RLS policies to them.
- A **read replica** (Option 4) is the documented scale step, adopted only if load tests show contention.

## Rationale
- **No new infrastructure:** a bounded pool and duration protect posting.
- **Readers do not block writers:** plain MVCC reads take no row locks.
- **RLS still applies** to reporting tables and to security-invoker views.
- **Why not Option 3:** materialized views would bypass the RLS backstop.
- **Why not Option 5:** an analytical store is unnecessary at the targets.

## Consequences
- **Positive:** simplicity; consistent tenant isolation; a clear freshness contract.
- **Negative:** reporting load still shares the primary until a replica is added; reporting-table refresh jobs must be incremental to stay cheap.
- **Follow-ups:** report query indexes (09), statement timeouts (11), replica threshold (11/12).

## Related requirements
NFR-PERF-01, NFR-PERF-03, NFR-PERF-05, NFR-PERF-06, RPT-01…06, INV-08, PUR-09, FIN-13, BT-06, NFR-SEC-11; FR-RPT-01…06, FR-INV-08, FR-FIN-13, FR-PUR-09; UX-DSH-01…05, UX-TBL-01, UX-TBL-10.
