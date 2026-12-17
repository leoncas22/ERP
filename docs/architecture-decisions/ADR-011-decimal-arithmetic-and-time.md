# ADR-011 — Decimal arithmetic and time handling

| Field | Value |
|---|---|
| Status | **Proposed** (2026-12-16) |
| Deciders | Product Owner (approval); Product Architect (proposal) |
| Related | [08 §8](../08-system-architecture.md#8-tax-engine-architecture), [08 §13.2](../08-system-architecture.md#132-backend) |

## Context
**Money.** IDR has 0 decimals for display and rounding (BR-TAX-08). However, AVG, quantities with UoM precision and exact tax base fractions (for example 11/12) need precise intermediate arithmetic (VAL-01…15, BR-TAX-07).

**Dates.** All date logic uses the **company timezone**: Asia/Jakarta by default, with Asia/Makassar and Asia/Jayapura also supported (D-04). The company timezone is authoritative for document dates, posting-date interpretation, period locks, valuation sequencing and all date rules (A-23, approved). Branch timezones affect display only. Storage is UTC (L10N-04).

## Problem
How do we avoid floating-point errors in money and cost, and day-boundary errors in date rules?

## Options considered
- **Arithmetic:** JavaScript `number`; integer minor units only; **arbitrary-precision decimal library** with PostgreSQL `NUMERIC`.
- **Time:** native `Date` only; **an IANA-timezone-aware library**; native Temporal (if mature in the chosen runtime).

## Decision
**Arithmetic:**
- **decimal.js** in the application and `NUMERIC` in PostgreSQL.
- Binary floating point is prohibited for money, quantity, cost and tax.
- Rounding happens only at defined points: per line by default, per document as a company setting, with rounding residuals recorded in cost records (VAL-13).

**Time:**
- **Luxon** in a single shared-kernel **company clock** service providing `companyToday(company)`, period-lock comparison and day boundaries.
- Timestamps are stored in UTC; document dates are stored as calendar dates interpreted in the company timezone.
- Native Temporal may replace Luxon later if it is stable in the chosen runtime.

## Rationale
- **Exactness and auditability:** exact decimal arithmetic gives reproducible valuation (VAL-15) and tax snapshots.
- **One clock service:** prevents scattered timezone logic, a classic source of off-by-one-day errors at 00:00 WIB, WITA and WIT.

## Consequences
- **Positive:** deterministic, testable calculations; boundary tests are easy to write.
- **Negative:** decimal objects are slower than numbers, which is negligible at the targets; developers must use the value objects (enforced by review and lint).

## Related requirements
D-03, D-04, A-23, L10N-02…05, BR-TAX-07, BR-TAX-08, BR-INV-11, BR-FIN-05, VAL-01…15; FR-FIN-14, FR-INV-07, FR-L10N-02, FR-L10N-04, FR-L10N-09; workflow W-VAL; UX-L10N-03.
