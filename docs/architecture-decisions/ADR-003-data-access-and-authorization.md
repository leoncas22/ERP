# ADR-003 — Data access and authorization model

| Field | Value |
|---|---|
| Status | **Proposed** (2026-12-16) |
| Deciders | Product Owner (approval); Product Architect (proposal) |
| Related | [08 §5.3–5.5](../08-system-architecture.md#53-defense-in-depth), [08 §12.4](../08-system-architecture.md#124-authorization-rbac-and-scope), [ADR-002](ADR-002-multi-tenant-isolation.md) |

## Context
Authorization is deny-by-default RBAC with predefined roles, and access = permission ∩ scope, where scope is tenant ⊃ company ⊃ branch ⊃ warehouse (05 AZ-01…10). Out-of-scope records must behave as non-existent (BR-TEN-06). The rules also cover segregation of duties (AZ-08), no self-role assignment (AZ-10, PO decision 2026-12-16), tenant-state overrides (AZ-07), field-level cost visibility (`view_cost`) and RESTRICTED-field masking (NFR-SEC-11). Background jobs must re-check permissions at execution (SY-03).

## Problem
Where and how are permission, scope and field-level rules enforced so that they are consistent across commands, queries, exports and jobs, and testable per resource?

## Options considered
1. **Encode scope in PostgreSQL RLS** (company, branch and warehouse policies from role assignments).
2. **A general policy engine** (OPA, Casbin or CASL) with an external policy language.
3. **An in-house policy module in IAM** generated from the 05 catalog, with an `authorize` call for single targets and a `scopeFilter` for lists, plus RLS for the tenant boundary only.

## Decision
**Option 3.**
- `authorize(actor, permission, target)` evaluates, in 05 §1.4 order: tenant state, then permission held in a scope covering the target (whose tenant, company, branch and warehouse are **loaded from the record**), then SoD and self-assignment rules, then approval limits, then support-session mode.
- `scopeFilter(actor, permission)` returns the units where the permission is held, applied as predicates in repositories.
- Field-level rules (cost omission, RESTRICTED masking) are applied in response mapping and exports.
- The role-to-permission map is code-defined configuration derived from 05 and tested against it.
- No authorization result is cached beyond the request (FR-IAM-03).
- Data access is possible only through module repositories inside `withTenantTransaction`. Modules never touch other modules' tables (PC-01, PC-09).

## Rationale
- **Scope belongs in one testable place.** Scope depends on per-permission role assignments, and duplicating that logic in SQL policies (Option 1) would create two authorization models that could drift. RLS stays simple (tenant equality) and therefore reliable as a backstop.
- **No second policy language.** Predefined roles and a four-level scope model are small. A general engine (Option 2) would still need custom scope filtering for lists, so it adds little.
- **Same rules everywhere.** One call path for API and worker guarantees jobs obey identical rules (SY-02/03).

## Consequences
- **Positive:** consistent enforcement; straightforward unit tests per permission × scope; BT-01…12 implementable as generated suites.
- **Negative:** developers must use the scoped repository APIs. This is mitigated by lint rules, an endpoint registry test requiring every route to declare its permission, and code review.
- **Extensibility:** discrete permission codes allow custom roles later (IAM-11, LATER) without redesign.

## Related requirements
NFR-SEC-02, NFR-SEC-03, NFR-SEC-11, IAM-03, IAM-04, IAM-08, BR-TEN-02, BR-TEN-06, BR-TEN-08, BR-TEN-09, BR-APR-02, BR-APR-03, 05 AZ-01…10, SY-01…05, FR-IAM-03, FR-IAM-04, FR-IAM-08, FR-RPT-03, FR-AUD-07; workflow W03; UX-LAY-06, UX-SEC-06.
