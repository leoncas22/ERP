# ADR-004 — Inventory ledger and valuation consistency

| Field | Value |
|---|---|
| Status | **Proposed** (2026-12-16) |
| Deciders | Product Owner (approval); Product Architect (proposal) |
| Related | [08 §6](../08-system-architecture.md#6-inventory-and-valuation-architecture) |

## Context
The baseline sets the valuation and inventory rules:
- Moving weighted average per **item × company** (D-02, PRD §9A), across all of a company's warehouses, bins and in-transit stock.
- No negative on-hand, available, in-transit or value (BR-INV-03).
- No future-dated stock documents (BR-INV-11).
- A **company-wide back-dating guard**: reject a posting if a later-dated movement of the same item exists anywhere in the company (BR-INV-12, VAL-05b).
- No historical re-costing; immutable postings with reversal at original cost (VAL-08); REVERSAL_NOT_SAFE (VAL-11).
- Reproducible valuation with integrity replay (VAL-13, VAL-15).
- A fixed check order (SD-08, VAL-05e).
- Concurrent operations must serialize without double allocation (BR-INV-07, SD-07).

## Problem
How do we guarantee these invariants under concurrent postings from many users and warehouses, in a way that is verifiable and reproducible?

## Options considered
1. **Balances only** (mutable quantity and value per location), with no ledger.
2. **Append-only ledger, value computed on read** (event sourcing without projections).
3. **Append-only ledger plus transactional projections**: a balance per item × location and **one valuation-state row per item × company** as the serialization point. Explicit row locks in a global order; READ COMMITTED.
4. **Option 3 using SERIALIZABLE isolation** instead of explicit row locks.
5. **Per-warehouse valuation** reconciled to company level.

## Decision
**Option 3.**
- A single **posting engine** (Inventory) is the only writer of ledger, balances and reservations. A **Valuation** module, called only by the engine, owns valuation state and cost calculation records.
- Each posting locks, in global order: company posting-calendar row (share), document, valuation states (by item), balances (by item, warehouse, bin), reservations, and then the numbering counter.
- Checks run in SD-08 order: period lock, future date (company timezone), sequence guard against the **locked** `lastEffectiveDate`, freeze, quantity, then value and valuation.
- Ledger rows and cost records are append-only (grants and trigger). Balances have check constraints.
- Lock timeouts and bounded retries apply, ending in `CONCURRENT_UPDATE`. Idempotency keys make retries safe.
- Value lives only at company level; per-location value is derived as quantity × AVG.

## Rationale
- **One serialization point per item × company.** Every movement of the item in the company locks the same row, so the MWA is company-wide by construction and the back-dating guard is race-free without scanning the ledger.
- **Checks after locks.** Quantity checks run after the balance locks, so concurrent transactions cannot pass on stale values. Database check constraints are a second barrier.
- **Explicit, deterministic locks** make contention points visible and testable. SERIALIZABLE (Option 4) aborts late, is harder to reason about for hot items, and offers no stronger guarantee for these invariants.
- **Ruled out:**
  - Option 1 loses auditability (INV-01, BR-INV-01).
  - Option 2 makes availability checks expensive and racy.
  - Option 5 contradicts D-02.
- **Full traceability.** Cost records store before and after values and the cost source, which enables replay (VAL-15) and the cost trace UI (UX-DET-05).

## Consequences
- **Positive:** strong, demonstrable integrity; parallelism across different items and companies; simple reconciliation (sum of on-hand plus in-transit = Q; sum of ledger value = V).
- **Negative:** a hot item serializes its postings (estimated ceiling 20–100 postings/s per item × company; to be load-tested, 08 AR-02). Every stock document must finish quickly, with no network I/O inside (PC-08). Bin moves also take the valuation lock (for the guard).
- **Required tests:** concurrency tests (parallel issue of the last unit, reservation vs. shipment, freeze vs. posting); multi-warehouse back-dating tests; property-based valuation tests; the PRD §9A worked example as a fixed regression test; fault-injection tests for atomicity.
- **Data volume:** the ledger, cost records and audit are time-partitioned (NFR-PERF-06); design in 09.

## Related requirements
D-02, INV-01…10, BR-INV-01…12, VAL-01…15, SD-06…08, NFR-REL-01, NFR-REL-04, NFR-PERF-06, A-23, A-24, PO stock-count rules 1–7 (03 S-03-6); FR-INV-01…08, FR-INV-10, FR-WHS-01, FR-WHS-02, FR-WHS-05, FR-WHS-06, FR-WHS-08, FR-PUR-08, FR-SAL-04, FR-SAL-09; workflows W-VAL, W07, W10, W11, W14, W17…W20; UX-FDB-03, UX-DET-04, UX-DET-05, UX-FRM-07.
