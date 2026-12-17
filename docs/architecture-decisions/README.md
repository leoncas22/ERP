# STOCKWISE — Architecture Decision Records

These ADRs record the significant decisions of [08 — System Architecture](../08-system-architecture.md). Each ADR has the same sections: Status, Context, Problem, Options considered, Decision, Rationale, Consequences, and Related requirements.

**Status values:** *Proposed* (awaiting Product Owner approval), *Accepted*, *Superseded by ADR-xxx*, *Rejected*. All ADRs below are **Proposed** until the PO approves Deliverable 08.

| ADR | Title | Status | Date |
|---|---|---|---|
| [ADR-001](ADR-001-architecture-style.md) | Architecture style: modular monolith with API and worker processes | Proposed | 2026-12-16 |
| [ADR-002](ADR-002-multi-tenant-isolation.md) | Multi-tenant isolation: shared schema with tenant_id and PostgreSQL RLS | Proposed | 2026-12-16 |
| [ADR-003](ADR-003-data-access-and-authorization.md) | Data access and authorization model | Proposed | 2026-12-16 |
| [ADR-004](ADR-004-inventory-ledger-and-valuation.md) | Inventory ledger and valuation consistency | Proposed | 2026-12-16 |
| [ADR-005](ADR-005-background-processing.md) | Background processing: PostgreSQL job queue as transactional outbox | Proposed | 2026-12-16 |
| [ADR-006](ADR-006-authentication-and-sessions.md) | Authentication and session architecture | Proposed | 2026-12-16 |
| [ADR-007](ADR-007-reporting-strategy.md) | Reporting strategy | Proposed | 2026-12-16 |
| [ADR-008](ADR-008-file-storage.md) | File storage approach | Proposed | 2026-12-16 |
| [ADR-009](ADR-009-backend-framework-and-data-access.md) | Backend framework and data-access layer | Proposed | 2026-12-16 |
| [ADR-010](ADR-010-frontend-stack-and-monochrome-enforcement.md) | Frontend stack and monochrome enforcement | Proposed | 2026-12-16 |
| [ADR-011](ADR-011-decimal-arithmetic-and-time.md) | Decimal arithmetic and time handling | Proposed | 2026-12-16 |
| [ADR-012](ADR-012-deployment-topology.md) | Deployment topology and environments | Proposed | 2026-12-16 |

**How to add an ADR.** Copy the section structure, use the next number, link the requirements it serves (PRD, FR, BR, NFR, workflow, UX IDs), and add it to this index and to 08 §18. Never edit an accepted ADR's decision; supersede it with a new ADR instead.
