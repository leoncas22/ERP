# STOCKWISE — Delivery Phase Strategy

| Field | Value |
|---|---|
| Document | Delivery Phase Strategy (planning and implementation governance) |
| Version | 1.17. The baseline (v1.1) was APPROVED by the Product Owner on 2026-12-17, with the decisions in §8.1 and §8.2. v1.4 applies the PO-approved P0.2/P0.3 swap (2026-12-18) and the approved data-protection policy for the core audit writer (§2.4). The PRD version is unchanged: resequencing is not a scope change (DC-08). v1.5 records P0.3 COMPLETE and the PO decisions from the P0.3 review (§8.3). v1.6 records P0.4 as implemented and reported, with the P0.4 values proposed for approval (§2.4). v1.7 records P0.4 COMPLETE, the approval of the P0.4 values (§2.4, gate E-4 met for P0.4) and the other PO decisions from the P0.4 review (§8.4). v1.8 records the PO approval of the P0.5 plan and the answers to its questions Q-01…Q-15 (§8.5). v1.9 records the approval of the P0.5a 09/10 slices, the authorization of P0.5a and the working rule from P0.5b (§8.6–8.7). v1.10 records P0.5a COMPLETE with CI run #11 (§8.8). v1.11 records P0.5b as implemented and reported under the §8.7 rule, awaiting PO review (§8.9). v1.12 records P0.5b COMPLETE with CI run #12 (§8.10). v1.13 records P0.5c as implemented and reported (§8.11). v1.14 records P0.5c COMPLETE with CI run #13 (§8.12). v1.15 records P0.5d as implemented and reported (§8.13). v1.16 records P0.5d COMPLETE with CI run #14 (§8.14). v1.17 records P0.5e as implemented and reported (§8.15) |
| Date | 2026-12-24 |
| Source | Product Owner direction of 2026-12-16 ("strict Phase-by-Phase Development Strategy"). Refines [PRD §17 Release Phasing](02-prd.md#17-release-phasing-retained-detailed-in-deliverable-12) |
| Baseline | [PRD v1.2](02-prd.md) · [08 System Architecture (proposed)](08-system-architecture.md) · [Traceability matrix](traceability-matrix.md) |
| Detailed phase map | **Reserved for Deliverable 12** (Implementation Roadmap). This document fixes the phase structure, gates and protocol; 12 fixes the per-subphase requirement allocation, acceptance criteria and estimates |
| Status of work | **P0.1 COMPLETE** and **P0.2 COMPLETE** (PO approvals of 2026-12-18; [P0.1 report](phase-reports/P0.1-report.md), [P0.2 report](phase-reports/P0.2-report.md)). **P0.3 COMPLETE** (PO approval of 2026-12-18; [P0.3 report](phase-reports/P0.3-report.md)). **P0.4 COMPLETE** (PO approval of 2026-12-22; [P0.4 report](phase-reports/P0.4-report.md)). **P0.5 plan APPROVED** (2026-12-22, §8.5; [P0.5 plan](phase-reports/P0.5-plan.md)). **P0.5a COMPLETE** (2026-12-22, §8.8; [P0.5a report](phase-reports/P0.5a-report.md)). **P0.5b COMPLETE** (2026-12-24, §8.10; [P0.5b report](phase-reports/P0.5b-report.md)). **P0.5c COMPLETE** (2026-12-24, §8.12; [P0.5c report](phase-reports/P0.5c-report.md)). **P0.5d COMPLETE** (2026-12-24, §8.14; [P0.5d report](phase-reports/P0.5d-report.md)). **P0.5e implemented and reported**, awaiting PO review (§8.15; [P0.5e report](phase-reports/P0.5e-report.md)) |

---

## 1. Principles

1. **One phase at a time.** Every planning phase and implementation subphase has a defined scope, a written plan, measurable acceptance criteria, tests, verification gates and **explicit Product Owner approval before the next one starts**.
2. **Completion is evidence, not compilation.** A phase is complete only when every acceptance criterion passes and the phase report shows the evidence. One failed criterion means the phase is not complete.
3. **Approved scope only.** Work follows the approved PRD, the functional requirements and the traceability matrix. Business rules are never removed or weakened. Scope changes require PO approval.
4. **Architecture is fixed by ADR.** The modular monolith (ADR-001) and the other accepted ADRs stay in force unless a new ADR is approved.
5. **The monochrome UI is mandatory** in every phase (PRD §11, 07).
6. **Do not over-document.** Planning deliverables contain what implementation needs to be correct and reviewable, and no more.

---

## 2. Planning phases (A0–A4)

### 2.1 Phase list

| Phase | Deliverable | Output | Status (2026-12-17) | Approval gate |
|---|---|---|---|---|
| **A0** | 08 — System Architecture (finalize) | [08-system-architecture.md](08-system-architecture.md), [ADR-001…012](architecture-decisions/README.md) | AI-01…AI-05 **decided** on 2026-12-17 (§8.2). The proposed technology choices are in use for P0.1. Formal acceptance of 08 and the ADRs is still pending | PO approves 08 and its issue resolutions; ADRs move to *Accepted* |
| **A1** | 09 — Database Design | Logical/physical data model per module schema, keys, constraints, RLS policies, roles and grants, partitioning, migration conventions | Written in slices per subphase: [09 v0.4](09-database-design.md) (P0.2–P0.4 approved; P0.5a proposed, 2026-12-22) | PO approval per slice |
| **A2** | 10 — API Specification | Resource and command catalog, request/response contracts, error codes, idempotency, pagination, versioning, session/CSRF conventions | Written in slices per sub-step (Q-02): [10 v0.1](10-api-specification.md) (conventions as built; P0.5a proposed, 2026-12-22) | PO approval per slice, at the start of each sub-step |
| **A3** | 11 — Security and Non-Functional Requirements | Concrete values and test criteria (timeouts, lifetimes, limits, parameters, latency targets, ASVS mapping) | Not started (not authorized) | PO approval. The **P0-critical subset** (§2.4) may be approved first |
| **A4** | 12 — Implementation Roadmap | **Detailed implementation phase map**: per-subphase requirement allocation, acceptance criteria, test plan, dependencies, estimates, environment build-out, version pinning, vendor selection | Not started (not authorized) | PO approval |

### 2.2 Order

A0 → A1 → A2 → A3 → A4, each stopping for approval. A3 and A4 may overlap with each other once A2 is approved, if the PO authorizes it, because neither changes the data model or API contracts.

### 2.3 Entry gates (revised 2026-12-17)

**P0.1 gate: met.** The PO authorized P0.1 on 2026-12-17. P0.1 is limited to the repository, tooling, the app shell, the development environment, database connectivity, and basic health and readiness checks. P0.1 **must not** implement any of the following:
- business database schema;
- tenant authorization;
- authentication or MFA;
- RBAC;
- inventory, purchasing or sales logic.

**P0.2…P0.5 gate.** Before a subphase implements the functionality listed here, these conditions must hold:

| # | Condition |
|---|---|
| E-1 | AI-01…AI-05 decided. **Met on 2026-12-17** (§8.2) |
| E-2 | The Deliverable 09 sections the subphase needs are approved |
| E-3 | The Deliverable 10 catalog plus detailed P0 contracts are approved (DC-14) |
| E-4 | The final values of the P0-critical security decisions (§2.4) are documented and approved before the affected authentication or security feature is built (DC-12) |
| E-5 | The Deliverable 12 P0–P4 structure and the detailed P0 section are approved (DC-11) |
| E-6 | `origin` is configured before P0.1 counts as published and before P0.2 completes (DC-10) |
| E-7 | Explicit PO instruction to begin the subphase |

### 2.4 P0-critical security decisions (proposed A3 subset)

These values are needed to build and test P0.1–P0.5. All other Deliverable 11 values may follow before the phase that needs them.

| Area | Decisions |
|---|---|
| Sessions | Access-token lifetime, refresh-token lifetime, idle timeout, absolute timeout, step-up MFA window, cookie attributes, CSRF mechanism (ADR-006) |
| Passwords | argon2id parameters, minimum length and composition policy, breached-password source (08 AI-05), throttling and lockout thresholds (NIST SP 800-63B aligned) |
| MFA | TOTP parameters (period, digits, allowed drift), recovery-code format, TOTP-secret encryption key management and rotation |
| Links and tokens | Invitation lifetime, password-reset link lifetime, MFA-reset request expiry |
| Rate limits | Authentication, MFA verification and recovery, Path T/P reset endpoints |
| Data protection | Initial classification catalog (SECRET / RESTRICTED / CONFIDENTIAL / INTERNAL) for P0 entities, audit allow-lists, log redaction paths |
| Support access | Maximum duration (≤ 24 h, already fixed), banner and revocation behavior |
| Platform | Secrets handling in local, CI and staging; TLS settings for local and staging |
| Cookies and browser | HttpOnly, Secure and SameSite policy per cookie; CSRF protection for cookie-authenticated requests; CORS and allowed-origin policy (added by the PO, DC-12) |
| Session invalidation | Behavior on logout, password change, MFA reset, role change, suspension and refresh-token reuse (added by the PO) |
| Authentication audit | Audited authentication events and their redaction rules (added by the PO) |

**Approved (DC-12).** The final values are documented before the affected functionality is implemented.

**Data protection for the core audit writer: APPROVED by the PO on 2026-12-18.**
- Classification levels: INTERNAL, CONFIDENTIAL, RESTRICTED, SECRET.
- Mandatory rules:
  1. Explicit field allow-lists.
  2. Never store complete request bodies or unrestricted database snapshots.
  3. SECRET is never recorded.
  4. RESTRICTED is masked or omitted.
  5. CONFIDENTIAL only as approved metadata and fields.
  6. INTERNAL only when allow-listed.
  7. Redaction happens before persistence.
  8. Credentials, passwords, session tokens, cookies, MFA secrets, recovery codes, API keys, private keys, invitation and password-reset tokens are never stored.
  9. Every record has actor, action, target, timestamp, tenant/company context and correlation ID.
  10. Append-only through application operations.

The catalog and allow-lists are in [09 §10](09-database-design.md).

**P0.4 values: APPROVED by the PO on 2026-12-22 as proposed (PD-07). Gate E-4 is met for P0.4.** P0.4 was built on the PO's instruction of 2026-12-18 (E-7) with the values below. They are kept in one place in code (`apps/api/src/iam/policy.ts`, `password.ts`, `totp.ts`), so a changed value is one edit plus its tests. Details: [ADR-006 implementation notes](architecture-decisions/ADR-006-authentication-and-sessions.md#implementation-notes-p04-2026-12-18).

| Area | Approved value |
|---|---|
| Access token | 10 minutes |
| Idle timeout (refresh expiry) | 30 minutes |
| Absolute timeout | 12 hours |
| Unfinished sign-in steps | 10 minutes |
| Step-up | A fresh TOTP code per sensitive action (recovery-code regeneration, password change); no time window |
| Cookies | `__Host-sw_session` and `__Secure-sw_refresh`: HttpOnly, Secure, SameSite=Strict, host-only |
| CSRF / CORS | Allowed Origin (Referer only when Origin is absent) + `Sec-Fetch-Site` + custom header; no CORS |
| argon2id | m = 64 MiB, t = 3, p = 4 |
| Password policy | 15–128 characters, no composition rules, offline seed blocklist and structural checks, no email local part |
| Throttling | Sign-in: 5 failures per account+IP / 15 min, 20 per account / 1 h, 100 attempts per IP / 15 min. TOTP: 5 / 15 min. Recovery codes: 5 / 1 h, then the factor locks. Password-change checks: 5 / 15 min |
| TOTP | SHA-1, 6 digits, 30 s, ±1 step, no replay |
| Recovery codes | 10 per set, 80-bit, salted SHA-256 |
| TOTP key management | AES-256-GCM, keyring `MFA_ENCRYPTION_KEYS` with versioned ids, `MFA_ACTIVE_KEY_ID` selects the key for new secrets; old ids stay for decryption. Re-encryption on rotation is not yet automated |
| Session invalidation | As ADR-006 implementation notes |
| Authentication audit | 11 security event actions in `audit.security_events` ([09 §5.9](09-database-design.md)) |

Still open from this area (PD-08): breached-password corpus source and update cadence (P0.4 L-4); invitation, password-reset and MFA-reset lifetimes and their rate limits. The P0.5 plan proposes values for them; they are **not approved** until the PO says so.

**P0.5 values: APPROVED by the PO on 2026-12-22 as proposed in [P0.5 plan §4](phase-reports/P0.5-plan.md) (§8.5 Q-04).** This closes the lifetimes and rate limits of PD-08. Breached-password corpus (§8.5 Q-05): option A now, option B as a deployment option, on the condition stated there.

---

## 3. Implementation phases (P0–P4)

The subphases below are the PO's breakdown. **Exit evidence** combines the PO's exit condition with the exit gate already approved in PRD §17. A phase exits only when both are met (DC-08). Detailed allocation of every FR to a subphase is Deliverable 12. A provisional allocation used to check dependencies is in §7.

### P0 — Foundation

| Subphase | Scope | Status |
|---|---|---|
| P0.1 | Repository, tooling & application shell (development environment and CI) | COMPLETE (2026-12-18) |
| P0.2 | Database & multi-tenant isolation (roles, migrations, tenant context, RLS) | COMPLETE (2026-12-18) |
| P0.3 | Application runtime & core audit foundation (API runtime, EN/ID localization, company-timezone clock, job runtime, core audit writer) | COMPLETE (2026-12-18) |
| P0.4 | Authentication, sessions & MFA | COMPLETE (2026-12-22) |
| P0.5 | RBAC, organization management & audit UI | Plan APPROVED 2026-12-22 ([plan](phase-reports/P0.5-plan.md)); P0.5a authorized 2026-12-22 |

**Note N-1 (2026-12-18). Resolved: the PO approved the swap on 2026-12-18; the table above shows the approved sequence.** Original note, kept for the record: The PO instruction of 2026-12-18 authorized "P0.2 — Database & Multi-Tenant Foundation". In the table above that content is **P0.3**, and P0.2 is the frontend and backend application foundations. The work was executed as instructed and is reported as P0.2. Proposed resolution: **swap the two rows**:
- P0.2 = database connection, tenant context and tenant isolation (done; [09 v0.1](09-database-design.md)).
- P0.3 = frontend and backend application foundations: EN/ID i18n framework, company-timezone clock, API skeleton (error codes, validation), **job runtime (DC-02)**.

The **audit writer core (DC-01)** was not built in P0.2: it needs the §2.4 data-protection decisions (classification catalog, audit allow-lists, redaction paths), which are not yet approved (E-4). It must be delivered before the authentication subphase, which writes audit records. Gates E-2 (09), E-3 (10) and E-5 (12) were not formally met before P0.2. The PO's explicit instruction (E-7) authorized the work, and 09 v0.1 was produced with it for approval.

**Exit condition (PO):** The application runs, users can authenticate, tenants and organization structures can be managed, and authorization boundaries work.

**Exit evidence (PRD §17 P0 gate):**
- Isolation and scope test suite green (BT-01…12 applicable to P0 resources).
- Secret scan green.
- MFA Path T and Path P (dual control) reset flows tested.
- Design conformance of the app shell and components in EN and ID.

### P1 — Master Data & Inventory

| Subphase | Scope |
|---|---|
| P1.1 | Product, category and unit-of-measure management |
| P1.2 | Supplier, customer, price lists and tax master data |
| P1.3 | Warehouse, bins and opening stock |
| P1.4 | Immutable inventory ledger and stock balances |
| P1.5 | Moving weighted average and company-wide back-dating guard |
| P1.6 | Warehouse transfers, stock opname and stock adjustments |

**Exit condition (PO):** Inventory movements and valuation are correct, traceable, concurrency-safe and testable.

**Exit evidence (PRD §17 P1 gate):**
- Quantity and valuation reconciliation green.
- PRD §9A worked example, reversal tests and back-dating guard (VAL-05b, BR-INV-12) tests pass.
- Concurrency tests pass.

### P2 — Procure-to-Pay

| Subphase | Scope |
|---|---|
| P2.1 | Purchase requests |
| P2.2 | Purchase orders and approvals |
| P2.3 | Goods receipt and partial receiving |
| P2.4 | Supplier invoices and accounts payable |
| P2.5 | Supplier payments and purchase returns |

**Exit condition (PO):** An end-to-end purchasing workflow works from request through receiving and supplier settlement.

**Exit evidence (PRD §17 P2 gate):**
- End-to-end P2P including partial receipt, return, reversal, debit note and refund.
- AP reconciliation.

### P3 — Order-to-Cash

| Subphase | Scope |
|---|---|
| P3.1 | Customer management and sales orders |
| P3.2 | Stock reservations and backorders |
| P3.3 | Picking, packing and shipments |
| P3.4 | Sales invoices and accounts receivable |
| P3.5 | Customer payments, returns and credit notes |

**Exit condition (PO):** An end-to-end sales workflow works from order confirmation through fulfillment and payment.

**Exit evidence (PRD §17 P3 gate):**
- End-to-end O2C including cancellation, partial shipment, return, credit note and refund.
- AR reconciliation.
- Tax snapshot immutability tests.

### P4 — Reporting & Hardening

| Subphase | Scope |
|---|---|
| P4.1 | Operational dashboards and reports |
| P4.2 | Customer/supplier statements and aging reports |
| P4.3 | CSV imports/exports, notifications and attachments |
| P4.4 | Security, performance and accessibility testing |
| P4.5 | Backup, restore and deployment |

**Exit condition (PO):** The application is demonstrable, documented, tested and deployed to the selected portfolio environment.

**Exit evidence (PRD §17 P4 gate):**
- Published load-test report (met / not met against PRD §12.3; claim policy applies).
- OWASP ASVS L2 checklist and security report.
- Accessibility audit (WCAG 2.2 AA).
- Successful restore drill.

---

## 4. Mandatory phase execution protocol

Every phase **and** subphase follows these steps in order.

| # | Step | Evidence in the phase report |
|---|---|---|
| 1 | Write an implementation plan | Plan document or section, approved before coding |
| 2 | Identify dependencies and affected modules | Dependency list; modules touched (08 §4) |
| 3 | Define measurable acceptance criteria | AC list traced to FR, user story and AC IDs (03, 04) |
| 4 | Implement only the approved scope | Diff limited to the plan; any deviation listed and justified |
| 5 | Write tests alongside the implementation | New tests listed per AC |
| 6 | Run relevant regression tests | Regression suite results |
| 7 | Run formatting, lint, typecheck, tests and production builds | Command outputs (pass/fail counts) |
| 8 | Browser verification for UI changes | Screens checked, EN and ID, screenshots, console errors |
| 9 | Verify tenant isolation and permission boundaries where applicable | BT suite results for affected resources |
| 10 | Verify monochrome design-system consistency | Colour-token lint result; UX-CHK checklist |
| 11 | When the schema changes: review migrations and test from a clean database | Migration list; clean-database run result |
| 12 | Update documentation to match the actual implementation | Docs changed |
| 13 | Commit and push verified work to `origin/main` | Commit hashes |
| 14 | Produce a detailed phase report | The report (§4.2) |

**Then STOP and wait for explicit Product Owner approval.** The next phase never starts automatically.

### 4.1 Definition of done

A subphase is done when:
- every acceptance criterion has passed, with evidence;
- steps 5–12 show no failures;
- the work is committed and pushed;
- the report has been delivered.

Successful compilation alone is never evidence of completion. A failed or unverified criterion keeps the phase open, and the report states which criterion failed and why.

### 4.2 Phase report template

```text
Phase report — <phase id> <title>
1.  Implemented features            (traced to FR / user story IDs)
2.  Files changed                   (grouped by module)
3.  Database changes                (migrations, policies, grants; clean-DB run result)
4.  API changes                     (endpoints/commands added or changed vs. Deliverable 10)
5.  Tests executed and results      (unit / integration / BT / property / E2E; pass-fail counts)
6.  Security checks                 (isolation, authorization, secret scan, dependency audit)
7.  Browser verification            (screens, EN/ID, monochrome check, console errors)
8.  Known limitations               (with ticket or follow-up phase)
9.  Git commit references           (hashes on origin/main)
10. Acceptance criteria results     (each AC: pass / fail, with evidence link)
```

### 4.3 Phase state

```mermaid
%%{init: {'theme':'neutral'}}%%
stateDiagram-v2
  [*] --> PLANNED
  PLANNED --> PLAN_APPROVED: PO approves plan + ACs
  PLAN_APPROVED --> IN_PROGRESS: implementation starts
  IN_PROGRESS --> VERIFYING: steps 5–12
  VERIFYING --> IN_PROGRESS: any check or AC fails
  VERIFYING --> REPORTED: all ACs pass, pushed, report delivered
  REPORTED --> IN_PROGRESS: PO requests changes
  REPORTED --> APPROVED: explicit PO approval
  APPROVED --> [*]
```

---

## 5. Scope and dependency rules

| # | Rule |
|---|---|
| SR-01 | Follow the approved PRD and the traceability matrix |
| SR-02 | Do not remove or weaken business rules |
| SR-03 | Do not introduce unrelated features |
| SR-04 | Do not skip prerequisites (§7, §8) |
| SR-05 | Do not mix several large phases into one uncontrolled implementation task |
| SR-06 | Preserve backward compatibility where relevant (migrations use expand/contract; public contracts versioned per 10) |
| SR-07 | Any scope change requires PO approval |
| SR-08 | Keep the modular monolith unless an approved ADR changes it |
| SR-09 | Keep the monochrome black-and-white UI mandatory |

---

## 6. Relationship to other documents

| Document | Relationship |
|---|---|
| PRD §17 | Retains the five-phase structure and exit gates. Subphase breakdown and resequencing come from this strategy (PRD v1.2 change history) |
| 08 System Architecture | Module boundaries (08 §4) define "affected modules" in step 2; ADRs bind implementation choices |
| 09 / 10 / 11 | Provide the schema, contracts and values each subphase plan cites |
| 12 Implementation Roadmap | Holds the **detailed** phase map: per-subphase FR allocation, acceptance criteria, test plans, estimates. §7 below is only a provisional check |
| Traceability matrix | Deliverable 12 will add a "phase" column so every requirement has exactly one delivering subphase |

---

## 7. Provisional requirement placement (dependency check only)

This placement was used to check that the PO breakdown has no gaps or ordering problems. It is **not** the approved phase map: that is Deliverable 12. Items marked † are placements this document proposes beyond the PO's subphase titles (see §8).

| Subphase | Provisional content (FR IDs from 03) |
|---|---|
| P0.1 | Monorepo, Compose for local dependencies, CI (format, lint, typecheck, test, build), boundary lint and colour-token lint, secret scanning (NFR-MNT-04/06, NFR-SEC-08) |
| P0.2 | Database roles, migrations, RLS, tenant-scoped transactions, tenant registry, idempotency store (FR-ORG-01 data layer, NFR-SEC-01). **Delivered** |
| P0.3 | API runtime (error codes, validation, correlation IDs, logging with redaction); EN/ID i18n framework; company-timezone clock; job runtime †; **audit writer core** † with the classification catalog (FR-L10N-01, FR-L10N-03, FR-L10N-05, FR-AUD-01/02/06/07/08, NFR-MNT-01/02). SPA shell, tokens and typography were delivered in P0.1 |
| P0.4 | Invitations, sign-in, sessions, password reset, MFA enrollment and recovery, Path T and Path P resets, tenant switcher, security email † (FR-IAM-01/02/05/06/07/09/10, FR-MFA-01…10, FR-NOTIF-01, FR-NOTIF-06) |
| P0.5 | Roles and scopes including AZ-10, org structure (companies, branches, BUs, **warehouse records** †, Tax Business Locations, settings, numbering), tenant suspension †, support access †, **ownership transfer** (approved, DC-13/AI-01), audit views, retention and secret scan (FR-ORG-02…04, FR-ORG-07, FR-TEN-07, FR-IAM-03/04, FR-AUD-03/04/05/07/09, FR-NOTIF-07, FR-L10N-02, FR-L10N-04, FR-L10N-06…09) |
| P1.1 | Items, categories, UoM and conversions, barcodes, item attribute lock, reason codes, company enablement (FR-MDM-01/02/03/07/09/10) |
| P1.2 | Suppliers, customers, customer groups, price lists, payment terms, tax codes, versions and determination, **tax calculation engine** † (FR-SUP-01/02/03/05, FR-CUS-01/04, FR-MDM-04/05/06; FR-FIN-14 calculation core) |
| P1.3 | Bins, warehouse operational settings, opening stock (FR-WHS-06 definitions, FR-INV-06) |
| P1.4 | Posting engine, ledger, balances, stock issue, no negative stock, **posting calendar / period lock** † (FR-INV-01/02/03/10, FR-FIN-12) |
| P1.5 | MWA valuation, back-dating guard, reversals, cost records, **stock and valuation cards** †, integrity replay (FR-INV-07, FR-INV-08, NFR-REL-04 inventory part) |
| P1.6 | Transfers, bin moves †, stock count with freeze, adjustments, **approval engine core** †, approval notifications, reorder levels † (FR-WHS-02/06/08, FR-INV-04/05/09, FR-ORG-05 approval matrix and FR-IAM-08 approval limits (moved from P0.5, §8.5 Q-08), FR-NOTIF-02). The other FR-ORG-05 operational settings arrive with the documents that use them (Q-08) |
| P2.1 | Purchase requests (FR-PUR-01) |
| P2.2 | PR-to-PO conversion, POs, revisions, short-close, PR/PO approvals (FR-PUR-02/03/04/06) |
| P2.3 | Goods receipt, partial receipt, over-receipt control, handheld receiving (FR-WHS-01, FR-PUR-05, FR-WHS-07 part) |
| P2.4 | Supplier invoice registration and matching, PPV, AP open items (FR-PUR-07) |
| P2.5 | Supplier payments, duplicate protection, payment reversal, purchase returns, **debit notes** †, note limits, **supplier refunds** † (FR-FIN-03/04/05/07/08/09, FR-PUR-08) |
| P3.1 | Credit check, sales orders with server pricing and snapshots, discount and credit approvals, cancellation (FR-CUS-02, FR-SAL-01/02/03/06) |
| P3.2 | Reservations, backorders, backorder allocation, optional expiry, related notifications (FR-SAL-04/05/07, FR-NOTIF-04/05) |
| P3.3 | Pick, pack, shipment, partial-shipment tracking, handheld picking (FR-WHS-03/04/05, FR-SAL-08, FR-WHS-07 part) |
| P3.4 | Sales invoices, **voids** †, AR open items (FR-FIN-01, FR-FIN-10) |
| P3.5 | Customer payments and allocation, sales returns, credit notes, **customer refunds** †, **write-offs** † (FR-FIN-02/06/08/11, FR-SAL-09) |
| P4.1 | Dashboards, report filters, saved views, freshness, locale-aware reports, purchasing and finance reports (FR-RPT-01/02/04/05/06, FR-PUR-09, FR-FIN-13) |
| P4.2 | Customer and supplier statements, aging (FR-CUS-03, FR-SUP-04) |
| P4.3 | CSV imports, background exports, **tenant data export** †, export-ready notification, attachments, masked audit export (FR-MDM-08, FR-RPT-03, FR-ORG-06, FR-NOTIF-03, FR-AUD-10, SD-12) |
| P4.4 | ASVS L2 review, load tests (PRD §12.3 claim policy), accessibility audit (NFR-SEC-10, NFR-PERF-*, NFR-USA-04) |
| P4.5 | Backup and restore drill, production-like deployment (NFR-REL-05, ADR-012) |

All 129 functional requirements in 03 have a provisional home above. No LATER requirement is placed.

---

## 8. Dependencies and conflicts found (decided — see §8.1)

| ID | Finding | Impact | Proposed resolution |
|---|---|---|---|
| **DC-01** | **Audit before P0.5.** Audit logs are listed in P0.5, but P0.4 (authentication, MFA resets) must already write audit records (MFA-10, SD-05, BR-AUD-01) | P0.4 cannot meet its own requirements | Build the **audit writer core** (append-only, allow-list redaction) in **P0.3**. P0.5 delivers audit views, retention and the secret scan |
| **DC-02** | **Jobs and email before P4.3.** Notifications are listed in P4.3, but P0 needs email for invitations (FR-NOTIF-01), password reset, MFA security notices (FR-NOTIF-06, MFA-08) and support-access notices (FR-NOTIF-07), plus jobs for support-session expiry | P0 workflows cannot complete without email | **Job runtime in P0.2**; email delivery and the security notifications in P0.4/P0.5. Each later feature ships its own notifications; P4.3 covers only the remainder (export-ready) |
| **DC-03** | **Approvals before P2.2.** Stock adjustments and count variances (P1.6) require value-tier approval (FR-INV-04/05, 05 §5 demo matrix), but approvals first appear in P2.2 | P1.6 cannot be completed as specified | Build the **approval engine core** (matrix, sequential levels, SoD) in **P1.6**; P2.2 adds the PR/PO document types |
| **DC-04** | **Period lock before finance.** Every stock posting checks the period lock first (SD-08), from P1.4 onward, but the period lock (FR-FIN-12) sits with finance | The P1.4 posting engine cannot implement the approved check order | Deliver the **posting calendar / period lock** in **P1.4** (state owned by Organization, 08 §4.1) |
| **DC-05** | **Warehouses appear twice.** P0.5 covers organization structure, which in the PRD includes warehouses (FR-ORG-02); P1.3 lists "Warehouse, bins". Warehouse-scoped roles and isolation tests (BT-04) need warehouses in P0 | Ambiguous ownership; P0 exit could not test warehouse scope | **P0.5** creates warehouse records as organization units; **P1.3** adds bins, warehouse operational settings and opening stock |
| **DC-06** | **Tax calculation not placed.** P1.2 says "tax master data", but PO lines (P2.2) and SO lines (P3.1) need calculation and snapshots | Undefined home for FR-FIN-14 core | Include the **tax calculation engine** (pure, test tables) in **P1.2**; snapshot integration with each document type |
| **DC-07** | **Requirements not named in the breakdown**: stock issue, bin moves, stock and valuation cards, reorder levels, tenant suspension, support access, tenant data export, debit notes, supplier and customer refunds, voids, write-offs, duplicate-payment protection, handheld screens | Risk of silent omission | Use the provisional placement in §7 (marked †); Deliverable 12 confirms it |
| **DC-08** | **Two sets of exit criteria.** PRD §17 gates are approved and more specific than the new exit conditions (for example, P0 requires Path T/P reset tests, secret scan and EN/ID design conformance). PRD §17 also put suppliers in P2 and customers and price lists in P3; the new breakdown moves them to P1.2 | Gates could be read as replaced; resequencing must be recorded | A phase exits only when **both** the PO exit condition and the PRD §17 gate are met. The resequencing is recorded in PRD v1.2; it is a **sequencing change, not a scope change** |
| **DC-09** | **Attachments late.** SD-12 says any transactional document accepts attachments, but attachments are in P4.3. Documents built in P1–P3 will lack them until P4.3 | SD-12 not met until P4.3 | Accept the deferral and record it as a known limitation in P1–P3 phase reports. Alternative: deliver attachments with the first document type in P1 |
| **DC-10** | **No repository yet.** The workspace is not a git repository and has no `origin` remote. Step 13 requires pushing to `origin/main`. Pushing directly to `main` also means no pull-request review step | Step 13 cannot run until a remote exists | P0.1 creates the repository. **The PO provides the remote URL and access.** CI runs on every push to `main`; the phase report and PO approval act as the review step |
| **DC-11** | **When is Deliverable 12 needed?** The P0 entry rule lists 09, 10 and P0 security decisions, but the detailed phase map is reserved for 12, which comes after 11 | Unclear whether P0 waits for all of 12 | **Option A:** approve 12 in full before P0. **Option B (recommended, avoids over-documentation):** approve 12's **phase-map structure plus the complete P0 section** before P0, and complete later phase sections before each phase starts |
| **DC-12** | **"Critical security requirements for P0" not defined** | The P0 entry gate cannot be checked | Approve the list in §2.4 as the A3 subset needed before P0 |
| **DC-13** | **Ownership transfer** (08 AI-01) is pending | If approved, it belongs in P0.5 with the other ownership and role controls | Decide with A0 |
| **DC-14** | **Size of Deliverable 10.** A full API specification for every module before P0 is large and partly speculative for P2–P4 | Conflicts with "do not prolong documentation" | Keep the PO's gate (10 approved before P0). Proposal for 10's depth: full conventions plus the complete resource and command catalog for all modules, full request/response schemas for P0 and P1, and schemas for P2–P4 completed in 10 revisions approved before each phase. Needs PO confirmation |
| **DC-15** | **NEXORA TOPUP reference.** Its delivery documents are not in this workspace | The strategy follows the PO's written description only | If there are specific NEXORA TOPUP conventions to copy (report format, branch policy, CI checks), provide them and they will be added |

### 8.1 PO decisions on DC-01…DC-15 (2026-12-17)

| ID | Decision |
|---|---|
| DC-01 | The core audit writer is built in **P0.3**. The audit UI and audit management screens come in **P0.5** |
| DC-02 | The background-job foundation is built in **P0.2** (renumbered **P0.3** by the 2026-12-18 swap). Security emails ship with their P0.4/P0.5 features, and each later phase introduces its own notifications |
| DC-03 | A reusable **approval engine** is built in **P1.6**, before the stock adjustment and stock opname approval flows. **P2.2** extends it to PR/PO |
| DC-04 | Company-level **period locking** is available in **P1.4**, before the first stock postings |
| DC-05 | Warehouse records are established in **P0.5**. Bins and opening stock come in **P1.3** |
| DC-06 | The tax engine foundation and its configuration are built in **P1.2**. Purchasing and sales document integration happens in their own phases |
| DC-07 | Every in-scope requirement must map to an implementation phase. No MUST requirement may be silently omitted |
| DC-08 | Both the strategy exit gate and the PRD exit gate must pass. **Where they differ, the stricter applicable condition governs** |
| DC-09 | Full transactional attachments are delivered in **P4.3**. P1–P3 phase reports must record the temporary limitation. **The MVP is not complete while required attachments are unimplemented** |
| DC-10 | Initialize a local git repository on `main` and make meaningful local commits. Do not invent a remote or credentials. When the PO supplies a GitHub remote, configure `origin` and push fast-forward only, **never force-push**. A remote is required before P0.1 counts as published and before P0.2 completes |
| DC-11 | **Staged roadmap.** Before P0, Deliverable 12 needs the P0–P4 structure plus a detailed P0 (tasks, dependencies, acceptance criteria). Each later phase's plan and its API/database requirements are approved before that phase starts. Not required before P0.1 |
| DC-12 | The §2.4 list is approved, plus the additions shown there: cookies, CSRF, CORS, session invalidation, and authentication audit and redaction |
| DC-13 | **Ownership transfer approved:**<br>1. The current Owner initiates and passes MFA.<br>2. The recipient, who must be an active member, accepts and passes MFA.<br>3. The transfer service removes the previous Owner role; this is not self-role modification.<br>4. All Owners are notified.<br>5. Every stage is audited.<br>6. Recovery of an unavailable sole Owner is a platform procedure with two distinct authorized operators and documented identity verification.<br>Delivered in **P0.5** |
| DC-14 | **Staged API specification.** A full endpoint catalog covers all modules. Detailed schemas, validation, error codes and authorization for P0 and P1 are approved before those features are implemented. P2–P4 details are approved before each phase. A full detailed specification is **not** required before P0.1 |
| DC-15 | **NEXORA verification conventions** apply in every phase where applicable:<br>- Verification: clean-state runs, migration checks and seed invariants, format, lint, typecheck, unit, integration and regression tests, production builds.<br>- Browser checks at desktop and mobile widths.<br>- Security and tenant-isolation tests, plus secret scanning.<br>- Process: meaningful commits, evidence-based phase reports, no force pushes, and no automatic move to the next phase |

### 8.2 Architecture issue decisions (08 §17.1)

| ID | Decision |
|---|---|
| AI-01 | Secure two-stage ownership transfer with MFA for both parties. Recovery of an unavailable sole Owner requires two authorized operators (= DC-13) |
| AI-02 | Add `IDEMPOTENCY_KEY_REUSED` for a key presented with a different payload. Identical retries return the original result |
| AI-03 | CSV imports use staging, validation and a controlled atomic apply step. Row and file-size limits are set in 11 |
| AI-04 | Statements are exact live calculations. Dashboard aging metrics are timestamped and display their "as of" time |
| AI-05 | Offline compromised-password list for MVP. Raw passwords are never sent to an external provider. List maintenance goes in 11 |

### 8.3 PO decisions from the P0.3 review (2026-12-18)

These decisions resolve the open items of the [P0.3 report](phase-reports/P0.3-report.md) §8 (L-1…L-4) and [09 §11](09-database-design.md) (DB-05…DB-07). They bind future phases.

| ID | Decision | Applies to |
|---|---|---|
| PD-01 | **Monthly audit partitioning** of `audit.audit_events` is prepared and applied **before go-live** (09 DB-05) | A migration before the first production data |
| PD-02 | **Seven-year retention is not an approved automatic purge rule.** Retention must be configurable and must respect **legal holds**; no audit record is purged automatically until a retention rule is approved (09 DB-05, FR-AUD-05) | The retention / maintenance work in P0.5 and later |
| PD-03 | A **platform-level audit trail is required before** tenant provisioning or any platform-administration feature is implemented (09 DB-06) | Must exist before those features ship |
| PD-04 | **Trusted proxy IP** (proposal of 09 DB-07 approved): only explicitly configured proxies are trusted; the edge proxy overwrites or strips client-supplied forwarding headers; the API never records a spoofed client address as trusted audit metadata | Implemented in P0.4 |
| PD-05 | The **shared Graphile Worker queue is approved for the MVP** (P0.3 L-4), on three conditions: minimal identifier-only payloads, tenant revalidation at execution, tenant-scoped execution | Every job type from now on |

### 8.4 PO decisions from the P0.4 review (2026-12-22)

Recorded as given. They resolve [P0.4 report](phase-reports/P0.4-report.md) §8 L-1 and set the scope of the next step.

| ID | Decision | Applies to |
|---|---|---|
| PD-06 | **P0.4 is approved and COMPLETE** | P0.4 |
| PD-07 | The **P0.4 values in §2.4 are approved as proposed**. Gate E-4 is met for P0.4 | P0.4 (L-1) |
| PD-08 | **Still open:** the breached-password corpus source and its update schedule (P0.4 L-4); the lifetimes and rate limits of invitations, password reset and MFA reset. The P0.5 plan proposes values; they are not treated as approved | P0.5 plan, Deliverable 11 |
| PD-09 | **P0.5 is authorized up to the plan only.** Coding P0.5 needs PO approval of the plan | P0.5 |

Finding during the start-of-step check (2026-12-22): `npm run verify` without a database (`TEST_DATABASE_URL` unset) had failed since P0.2, because the migrations suite opened its admin connection in the `describe` body, which Vitest runs even for a skipped suite. Every recorded verify run used a database, so earlier evidence is unaffected. Fixed with the PO's permission in `f36febe` (test file only); verify now passes both without a database and with `REQUIRE_DB_TESTS=1`.

### 8.5 PO decisions on the P0.5 plan (2026-12-22)

The [P0.5 plan](phase-reports/P0.5-plan.md) is **APPROVED** with the answers below, recorded as given. The question IDs are those of the plan's §9.

| ID | Decision |
|---|---|
| Q-01 | Yes. The P0.4 slice of 09 v0.3 is approved |
| Q-02 | Yes. Gate E-3 is met by a Deliverable 10 slice per sub-step, approved at the start of each sub-step |
| Q-03 | Yes. The P0.5 plan becomes the P0.5 section of Deliverable 12 |
| Q-04 | The values in plan §4 are approved as proposed |
| Q-05 | Option A now, option B as a deployment option. Condition: before bundling, verify the licence and size of the source and record the source, version and checksum. If the licence does not allow redistribution in a public repository, stop and offer alternatives |
| Q-06 | TO (existing `privileged` memberships are mapped to Tenant Owner) |
| Q-07 | Yes. BT-04 in its P0 form; the receipt form is re-run in P2.3 |
| Q-08 | Yes, as recommended: FR-ORG-05 and FR-IAM-08 move out of P0.5 (the approval matrix and limits to P1.6, the other operational settings to the phases of their documents) |
| Q-09 | Yes, as recommended: FR-ORG-01 and FR-ORG-04 are completed in P0.5e; the export part of BT-08 is tested in P4.3 |
| Q-10 | Sole-Owner recovery is a documented runbook, not a feature |
| Q-11 | Yes. L-7 and L-8 as proposed in plan §3.1 |
| Q-12 | A platform procedure that records the previous address, built in P0.5e |
| Q-13 | Yes, only in P0.5c (Mailpit in Compose and the matching CI Compose check) |
| Q-14 | Report and approval per sub-step for P0.5a–f. For g–h and i–j, per group is allowed |
| Q-15 | Push after each sub-step is approved. The PO pushes; the implementer does not |

Effect on §7: FR-ORG-05 and FR-IAM-08 have left the P0.5 row; the approval matrix and limits are now in P1.6 (Q-08).

### 8.6 PO decisions on the P0.5a slices (2026-12-22)

[09 v0.4](09-database-design.md) and [10 v0.1](10-api-specification.md) for P0.5a are **APPROVED**. **P0.5a is authorized (E-7).**

| ID | Decision |
|---|---|
| DB-14 | Yes: Tax Business Locations move to P0.5b |
| DB-15 | Yes, as proposed |
| DB-16 | Backfill with FORCE RLS switched off temporarily inside the migration transaction. Tests must prove that FORCE RLS on `iam.memberships` is on again after the migration, and that the migration rolls back completely when any step fails |
| DB-17 | Yes |
| DB-18 | Yes |
| DB-19 | Write one audit record per backfilled assignment, actor `system:migration` |
| API-01 | Yes |
| API-02 | Yes |
| API-03 | Yes, from P0.5b |
| API-04 | Yes |
| API-05 | Yes, with the English names for the EN locale, as the EN/ID rule requires |

### 8.7 Working rule from P0.5b (PO, 2026-12-22)

- For each sub-step, write its 09/10 slice and implement it **in the same round**. The PO approves the slice together with the report at the end.
- Stop **before coding** only when the sub-step needs a new security value outside §2.4, changes scope, departs from an ADR, or raises a question whose answer changes the database design. Otherwise take the safest option, record it as a decision in the report, and continue.
- Update documents only as far as needed. No round that contains only documents.

### 8.8 P0.5a approval (PO, 2026-12-22)

- **P0.5a APPROVED**, on condition of green CI. The PO pushed `main` (`d0acc2f`). GitHub Actions **CI run #11 (id 50975276911): success**. Both jobs passed: `verify` on PostgreSQL 18 and `db-compat-pg15` on PostgreSQL 15. **P0.5a is COMPLETE.**
- **D-1 accepted for now.** The PostgreSQL 15 and CI evidence come from run #11. At the start of P0.5b, run `docker compose up` and check the browser through Caddy once Docker works again. If Docker still fails, record it as a limitation and continue.
- **D-2 approved:** `iam.is_own_membership()` runs as the invoker, with `search_path` locked; the rule is unchanged.
- **Approved notes:** the `owner2` seed account; deterministic ordering; the target types of denied-read events; the corrected backfill audit format.

### 8.9 P0.5b status (2026-12-22)

- P0.5b (organization management) implemented with its 09 §5.12 and 10 §4 slices in one round (§8.7). Decisions DB-20…DB-27 and API-06…API-12 await PO approval with the [P0.5b report](phase-reports/P0.5b-report.md). Not pushed.
- D-1: Docker Desktop still failed at the start of P0.5b (engine error), so `docker compose up` and the browser check through Caddy were not possible. Recorded as a limitation; the browser check ran against the local stack instead (API and Vite on a separate database), as in P0.5a.

### 8.10 P0.5b approval (PO, 2026-12-24)

- **P0.5b APPROVED**, on condition of green CI. The PO pushed `main` (`cae1955`). GitHub Actions **CI run #12 (id 51504211521): success** (`verify` on PostgreSQL 18, `db-compat-pg15` on PostgreSQL 15). **P0.5b is COMPLETE.**
- **Decisions DB-20…DB-27 and API-06…API-12 approved** as chosen in the report. **NIB is 13 digits**, confirmed (BPS/OSS validation).
- Notes N-1…N-4 accepted. N-2 is carried out in P0.5c: organization setup moves to the Administration group together with user administration.
- **P0.5c authorized** under §8.7, with the invitation values and rate limits of [P0.5 plan §4](phase-reports/P0.5-plan.md). A new security value is a stop condition.
- **D-1 closed.** Docker works again. P0.5a and P0.5b passed the browser check through Caddy on Compose, and a second mutation round (45) ended with every mutation caught ([P0.5b report §5.3–5.4](phase-reports/P0.5b-report.md)).

### 8.11 P0.5c status (2026-12-24)

- P0.5c (users, invitations, role administration, email) implemented with its 09 §5.13 and 10 §5 slices in one round (§8.7). Decisions DB-28…DB-36 and API-13…API-19 await PO approval with the [P0.5c report](phase-reports/P0.5c-report.md). Not pushed.
- Security values are those of [P0.5 plan §4](phase-reports/P0.5-plan.md); no new one was added.
- N-2 done: organization setup is in the Administration group with user administration.
- D-1 again: Docker Desktop failed again before the Compose check of P0.5c, so Mailpit was checked with `docker compose config` only. The invitation flow was checked in the browser on the production build with a local SMTP catcher.

### 8.12 P0.5c approval (PO, 2026-12-24)

- **P0.5c APPROVED.** GitHub Actions **CI run #13 (id 51511676168) on `d8789ba`: success** on PostgreSQL 18 and 15. **P0.5c is COMPLETE.**
- **Decisions DB-28…DB-36 and API-13…API-19 approved.** Notes N-2 to N-4 noted.
- **N-1, PO change to 05:** only an Owner removes `TA` from another person. An Administrator who tries gets `403` and the attempt is audited; Owners are still told by email (05 v1.2, footnote ³).
- **P0.5d authorized** under §8.7: password reset and security emails with the values of [P0.5 plan §4](phase-reports/P0.5-plan.md).
- D-1 stays open: the check on Compose with Mailpit has no recorded result ([P0.5c report §11](phase-reports/P0.5c-report.md)).

### 8.13 P0.5d status (2026-12-24)

- P0.5d (password reset and security emails) implemented with its 09 §5.14 and 10 §6 slices in one round (§8.7). Decisions DB-37…DB-42 and API-20…API-26 await PO approval with the [P0.5d report](phase-reports/P0.5d-report.md). Not pushed.
- Security values are those of [P0.5 plan §4](phase-reports/P0.5-plan.md); no new one was added.
- The parts of FR-NOTIF-06 about MFA reset (P0.5f) and the previous address (Q-12, P0.5e) arrive with their sub-steps.
- D-1 still open: the Docker engine did not answer, so neither the invitation nor the reset flow has run on Compose with Mailpit. Both were checked in the browser on the production build with a local SMTP catcher.

### 8.14 P0.5d approval (PO, 2026-12-24)

- **P0.5d APPROVED.** GitHub Actions **CI run #14 (id 51525281249) on `bd0d1fc`: success** on PostgreSQL 18 and 15. **P0.5d is COMPLETE.**
- **Decisions DB-37…DB-42 and API-20…API-26 approved.** Notes N-5 to N-7 noted.
- **PO change to API-22:** dead links use one neutral code, `LINK_INVALID`, for invitations and password resets (03 v1.2, 10 §6.2). The answer stays the same for every kind of dead link.
- **D-1 closed.** Docker works again. The invitation flow (30/30) and the reset flow (24/24) passed in the browser on Compose, through Caddy and Mailpit ([P0.5c report §11](phase-reports/P0.5c-report.md), [P0.5d report §11](phase-reports/P0.5d-report.md)).
- **P0.5e authorized** under §8.7: platform administration and the platform audit trail with the values of [P0.5 plan §4](phase-reports/P0.5-plan.md). The export part of BT-08 stays in P4.3 (Q-09). The first platform operator is created by a command that is audited, never by a public endpoint. A new security value is a stop condition.

### 8.15 P0.5e status (2026-12-24)

- P0.5e (platform administration and platform audit trail) implemented with its 09 §5.15 and 10 §7 slices in one round (§8.7). Decisions DB-43…DB-54 and API-27…API-34 await PO approval with the [P0.5e report](phase-reports/P0.5e-report.md). Not pushed.
- **Change to 05 for approval:** one new permission, `platform.identity.email_change`, for platform operators (05 v1.3). Q-12 needs it and 05 had none.
- FR-ORG-01 is complete. FR-ORG-04 is complete except the export part of BT-08 (P4.3, Q-09). The previous-address part of FR-MFA-08 is complete.
- No new security value. The 30 days for the previous address come from FR-MFA-08.
- Checked on Compose, through Caddy and Mailpit, including the upgrade of a database with data.

---

## 9. What Deliverable 12 will add

- Final requirement-to-subphase allocation, with a phase column added to the traceability matrix.
- Per-subphase acceptance criteria referencing 04 story ACs and new technical ACs.
- Per-subphase test plan (unit, integration, BT isolation, property, E2E, browser, accessibility).
- Dependency graph between subphases.
- Estimates and sequencing.
- Environment build-out order.
- Pinned versions and selected vendors (closing 08 §17.2).
- Load-test plan backing any capacity claim.

---

## 10. Change log

| Version | Date | Summary |
|---|---|---|
| 1.17 | 2026-12-24 | Status: P0.5e implemented and reported, awaiting PO review; new permission `platform.identity.email_change` proposed in 05 v1.3 (§8.15) |
| 1.16 | 2026-12-24 | P0.5d approved and COMPLETE: CI run #14 green on PostgreSQL 18 and 15; DB-37…DB-42 and API-20…API-26 approved; neutral code `LINK_INVALID` for dead links (§8.14); P0.5e authorized |
| 1.15 | 2026-12-24 | Status: P0.5d implemented and reported, awaiting PO review (§8.13) |
| 1.14 | 2026-12-24 | P0.5c approved and COMPLETE: CI run #13 green on PostgreSQL 18 and 15; DB-28…DB-36 and API-13…API-19 approved; PO change to 05 on removing the Administrator role (§8.12); P0.5d authorized |
| 1.13 | 2026-12-24 | Status: P0.5c implemented and reported, awaiting PO review (§8.11) |
| 1.12 | 2026-12-24 | P0.5b approved and COMPLETE: CI run #12 green on PostgreSQL 18 and 15; DB-20…DB-27, API-06…API-12, NIB 13 digits and notes N-1…N-4 approved (§8.10); P0.5c authorized |
| 1.11 | 2026-12-22 | Status: P0.5b implemented and reported, awaiting PO review; D-1 limitation recorded again (§8.9) |
| 1.10 | 2026-12-22 | P0.5a approved and COMPLETE: CI run #11 green on PostgreSQL 18 and 15; D-1 accepted for now, D-2 and the report notes approved (§8.8) |
| 1.9 | 2026-12-22 | P0.5a slices approved with DB-14…DB-19 and API-01…API-05 (§8.6); P0.5a authorized; working rule from P0.5b (§8.7) |
| 1.8 | 2026-12-22 | PO approval of the P0.5 plan with answers Q-01…Q-15 (§8.5): 09 P0.4 slice approved, staged 10 slices (E-3), plan as the P0.5 section of 12 (E-5), P0.5 values approved (§2.4), corpus option A with a licence condition, FR-ORG-05/FR-IAM-08 moved to later phases, push after each approved sub-step by the PO |
| 1.7 | 2026-12-22 | PO approvals: P0.4 COMPLETE; §2.4 P0.4 values approved (E-4 met for P0.4); PO decisions PD-06…PD-09 (§8.4); P0.5 authorized up to the plan only. Records the no-database verify finding and its fix. Phase order, earlier decisions and the PRD unchanged |
| 1.6 | 2026-12-18 | Status: P0.4 implemented and reported, awaiting PO review. §2.4: P0.4 values listed as proposed for approval. No baseline change |
| 1.5 | 2026-12-18 | PO approvals: P0.3 COMPLETE; P0.3 review decisions PD-01…PD-05 (§8.3). P0.4 authorized. Phase order and earlier decisions unchanged; PRD unchanged |
| 1.4 | 2026-12-18 | PO approvals: P0.2 COMPLETE; P0.2/P0.3 swap (note N-1 resolved); data-protection policy for the core audit writer (§2.4). P0.3 authorized. PRD unchanged |
| 1.3 | 2026-12-18 | Status: P0.2 (database and multi-tenant foundation) implemented and reported. Note N-1 records the P0.2/P0.3 numbering deviation, the deferred audit writer core and the gate status, for PO confirmation. No baseline change |
| 1.2 | 2026-12-18 | Status only: the PO approved P0.1 as COMPLETE (10/10 ACs) and supplied the GitHub remote; `origin` configured and `main` published fast-forward (DC-10). No baseline change; P0.2 still gated |
| 1.1 | 2026-12-17 | PO approval with decisions: §8.1 (DC-01…DC-15) and §8.2 (AI-01…AI-05). Entry gate split: P0.1 authorized now; P0.2+ gated (§2.3). §2.4 extended with cookie, CSRF, CORS, session-invalidation and auth-audit items. Ownership transfer placed in P0.5 |
| 1.0 | 2026-12-16 | First version from the PO's phase-by-phase direction: planning phases A0–A4, P0 entry gate, implementation phases P0–P4 with exit evidence, execution protocol, report template, scope rules, provisional placement and dependency findings DC-01…DC-15 |
