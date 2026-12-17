# ADR-001 — Architecture style: modular monolith with API and worker processes

| Field | Value |
|---|---|
| Status | **Proposed** (2026-12-16) |
| Deciders | Product Owner (approval); Product Architect (proposal) |
| Related | [08 §2](../08-system-architecture.md#2-architecture-style-evaluation), [08 §4](../08-system-architecture.md#4-domain-and-module-architecture) |

## Context
STOCKWISE is a portfolio and reference implementation maintained by a small team (D-01). It covers fourteen business and technical areas: IAM, organization, master data, inventory, valuation, procurement, sales, finance, tax, approvals, notifications, reporting, audit and jobs. The core business operations, stock and financial postings, must be atomic across ledger, valuation, balances, reservations, open items, status and audit (SD-08, BR-REL-01). Capacity targets are design targets: 10 tenants initially, 100 in a future scenario, and 50,000 movements per tenant per day (PRD §12.3).

## Problem
Which architectural style gives transactional integrity, clear domain boundaries and manageable operations for this team and scale, without giving up a path to future extraction?

## Options considered
1. **Modular monolith.** One codebase and image, strict module boundaries, one database, two runtime process types (API and worker).
2. **Microservices.** A service per domain with its own database, communicating over the network (sagas for posting).
3. **Layered monolith without module boundaries.**
4. **Serverless functions** with managed services.

## Decision
Adopt a **modular monolith**:
- 15 modules (14 business and technical modules plus a shared kernel) with published interfaces, module-owned PostgreSQL schemas and the prohibited-coupling rules PC-01…PC-12;
- dependency boundaries enforced in CI;
- deployment as one image running as **API** (stateless, replicated) and **worker** (background jobs) processes.

## Rationale
- **Atomicity.** Cross-module postings run in **one ACID transaction** through a unit of work (08 §4.3). Microservices would need sagas with compensations for every posting, which risks ledger and valuation divergence (VAL-15, NFR-REL-04).
- **Scale fit.** The estimated peak (≈ 45 movements/s at 10 tenants) fits one PostgreSQL primary, to be confirmed by load test. The API scales horizontally (NFR-PERF-04).
- **Cost.** It has the lowest development, testing and operations cost for a small team (K-04).
- **Patterns.** Enterprise patterns (bounded contexts, ports and adapters, outbox, idempotency, RLS, ADRs) are still demonstrated.
- **Why not a plain layered monolith:** it fails maintainability goals (NFR-MNT-*) as coupling grows.
- **Why not serverless:** a poor fit for row-locking transactions and pooled PostgreSQL connections.

## Consequences
- **Positive:** simple deployment; one database to back up and restore; full workflow integration tests against a real database; refactoring across modules is cheap.
- **Negative:** one deployable means one release cadence; a module defect can affect the whole process (mitigated by tests and graceful degradation of jobs); the database is the shared scaling limit (08 AR-03, AR-08).
- **Follow-ups:** boundary lint rules (dependency-cruiser) and database grants per module schema; the composition root wires ports (`CreditExposure`, `ApprovableDocument`).
- **Extraction path:** Notifications and Reporting are the most likely candidates if ever needed.

## Related requirements
D-01, BR-REL-01, SD-08, NFR-PERF-04, NFR-MNT-01…06, NFR-REL-01, PRD §12.3; workflows W-P2P, W-O2C.
