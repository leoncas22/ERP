# ADR-002 — Multi-tenant isolation: shared schema with tenant_id and PostgreSQL RLS

| Field | Value |
|---|---|
| Status | **Proposed** (2026-12-16) |
| Deciders | Product Owner (approval); Product Architect (proposal) |
| Related | [08 §5](../08-system-architecture.md#5-multi-tenant-security-architecture), [ADR-003](ADR-003-data-access-and-authorization.md) |

## Context
Tenants must never see or reference each other's data (NFR-SEC-01…03, BR-TEN-01…06). One identity can belong to several tenants with one login and one MFA (IAM-07, MFA-03…05). Platform administrators have no standing tenant-data access; support access is tenant-approved, at most 24 h and read-only by default (BR-TEN-07, D-11). Targets: 10 tenants initially, 100 in the future scenario, a small operations team.

## Problem
Which tenant isolation strategy gives strong, testable isolation while keeping migrations, backups and cross-tenant identity manageable?

## Options considered
1. **Shared database, shared schema, `tenant_id` on every tenant-owned row**, with application enforcement only.
2. **Option 1 plus PostgreSQL Row-Level Security** as defense in depth, plus composite foreign keys including `tenant_id`.
3. **Schema per tenant.**
4. **Database per tenant.**

## Decision
**Option 2.** Shared database and schema, with `tenant_id` on every tenant-owned row. Isolation is enforced by:
- tenant context resolution from a verified membership (client IDs are selectors only);
- the authorization service;
- tenant-scoped data access, available only inside `withTenantTransaction`, which sets a **transaction-local** tenant setting;
- **RLS policies** on every tenant-owned table (`ENABLE` and `FORCE`), with the runtime role neither owner nor `BYPASSRLS`;
- **composite foreign keys** including `tenant_id` (and `company_id` for company-owned data).

RLS enforces the tenant boundary only. Company, branch and warehouse scope stay in the application authorization layer (ADR-003).

## Rationale
- **One global identity** with memberships is natural in a shared schema.
- **One migration run, one backup, one restore drill:** suited to a small team and NFR-REL-05.
- **Independent backstop.** RLS catches application-layer mistakes (a missing filter shows zero rows instead of leaking). Missing context fails closed.
- **Database-level referential integrity.** Composite foreign keys make cross-tenant references impossible (BR-TEN-03).
- **Why not schema- or database-per-tenant:** they multiply migrations, pools and restore work. Their main advantage, per-tenant physical separation and restore, is not required. Tenant data export (ORG-06) covers portability.

## Consequences
- **Positive:** strong layered isolation; simple operations; cross-tenant platform metadata (registry, integrity counts) is easy to compute without touching business data.
- **Negative:** point-in-time restore is whole-database; correctness depends on discipline (every new table needs a policy). Noisy neighbors are mitigated by quotas (NFR-PERF-07).
- **Mandatory controls:** a CI check that every tenant-owned table has RLS enabled and forced with a policy; a startup self-check of runtime role attributes; BT-01…12 isolation suites; no use of session-level settings with pooled connections.
- **Platform paths** use a separate `app_platform` role with no grants on tenant business tables. Support sessions act through the support principal.

## Related requirements
NFR-SEC-01…03, BR-TEN-01…07, AZ-05, AZ-09, D-11, FR-TEN-07, ORG-01, ORG-04, ORG-06, IAM-07, BT-01…12; workflows W01, W24, W25; UX-SEC-04, UX-SEC-05, UX-SEC-07.
