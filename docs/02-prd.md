# STOCKWISE — Product Requirement Document (PRD)

| Field | Value |
|---|---|
| Document | 02 — Product Requirement Document |
| Version | **1.2 — APPROVED PRODUCT REQUIREMENTS BASELINE** |
| Status | **APPROVED** by the Product Owner on 2026-12-16 (v1.0); v1.1 records PO decisions of 2026-12-16 on items raised in deliverables 03/05; v1.2 records the PO's phase-by-phase delivery strategy (§17). Changes require a documented change request and a new version. |
| Date | 2026-12-16 |
| Inputs | Planning brief; [01 — Business Discovery Document v1.1](01-business-discovery.md); Product Owner decisions of 2026-12-16 |
| Downstream deliverables | [03 Functional Requirements](03-functional-requirements.md) · [04 User Stories & Acceptance Criteria](04-user-stories-acceptance-criteria.md) · [05 Role & Permission Matrix](05-role-permission-matrix.md) · [06 Business Process & Workflows](06-business-process-workflows.md) · [07 UI/UX Design Requirements](07-ui-ux-design-requirements.md) · [Traceability Matrix](traceability-matrix.md) · [08 System Architecture (proposed)](08-system-architecture.md) · [Architecture Decision Records](architecture-decisions/README.md) · [Delivery Phase Strategy](delivery-phase-strategy.md) |

### Change history
| Version | Date | Author | Summary |
|---|---|---|---|
| 0.1 | 2026-12-16 | Product Architect (Claude) | First draft: scope, 12 modules, workflows, business rules, monochrome design system, NFRs, 15 open decisions. |
| 0.2 | 2026-12-16 | Product Architect (Claude) | Incorporated PO decisions D-01…D-15 (§18). Added: Branch vs Business Unit model (§4.2), data-scope model (§4.4), moving-weighted-average valuation rules (§9A), tax configuration and snapshots (§9B), Indonesian localization and identity fields (§12.6), audit-log data protection (§7.12, §12.1), MFA enrollment/recovery/reset (§7.11A). Custom roles moved to LATER. Capacity figures reframed as portfolio design and test targets. New recommendations R-01…R-10 awaiting PO approval (§18.2). |
| 0.3 | 2026-12-16 | Product Architect (Claude) | R-01…R-10 approved by PO (§18.2). R-03 clarified: document date vs posting timestamp, valuation-sequence guard rejecting unsafe back-dated stock postings, immutable cost snapshots, cost-calculation trace (VAL-05, VAL-05a…e, VAL-13). R-07 clarified: platform-controlled administrative MFA reset with identity verification, dual control for privileged and multi-tenant identities, verified-channel notification (§7.11A rewritten). Tax engine generalized into configurable tax rules with calculation methods, transaction classifications, statutory rates and taxable-base factors; 12% × 11/12 no longer implied as universal; certified-software disclaimer (§9B rewritten). NPWP / NITKU / legacy NPWP-15 / branch code separated (§4.2, §12.6). Assumptions register refreshed (§14). |
| **1.0** | 2026-12-16 | Product Owner (approval); Product Architect (Claude) (edits) | **Approved baseline.** PO approved D-01…D-15, R-01…R-10, all §14 assumptions and the v0.3 clarifications. A-18 promoted to mandatory rule **BR-INV-11** (no future-dated stock documents). VAL-05b states explicitly that the guard covers **all warehouses, bins and in-transit stock of the company**. VAL-08/VAL-15 strengthened (reversals never change historical cost; automated integrity tests). MFA-03 clarified (no administrative role in any tenant). `[ASSUMPTION]` tags converted to `[APPROVED ASSUMPTION]`. **Editorial only, no scope change:** IDs added to previously unnumbered requirements: notifications NOTIF-01…07 (§10), performance NFR-PERF-01…07 (§12.3), usability NFR-USA-01…06 (§12.4), maintainability NFR-MNT-01…06 (§12.5), so that they can be traced. |
| **1.1** | 2026-12-16 | Product Owner (decisions); Product Architect (Claude) (edits) | **Change request: PO decisions on items raised in deliverables 03 and 05.** A-22, A-23, A-24 approved and added to §14. Auditor with Export (`AUDX`) approved as a predefined role variant. Tenant Owner self-role assignment **not approved**: new rule 05 AZ-10 (`SELF_ROLE_ASSIGNMENT_PROHIBITED`); ownership transfer to be a separate controlled, audited process (scope detail open, 08 issue AI-01). Stock-count variance posting rules confirmed (03 FR-INV-05). Working defaults (Inter, demo approval tiers, demo numbering, demo tax categories) confirmed as configurable defaults, not statutory requirements. No other scope change. System Architecture (08) authorized. |
| **1.2** | 2026-12-16 | Product Owner (direction); Product Architect (Claude) (edits) | **Change request: phase-by-phase delivery strategy.** §17 now points to [Delivery Phase Strategy](delivery-phase-strategy.md): planning phases A0–A4, implementation subphases P0.1…P4.5, a mandatory execution protocol and PO approval after every phase. **Resequencing only, no scope change:** suppliers, customers and price lists move from P2/P3 into P1.2. The existing §17 exit gates are kept and apply together with the PO's exit conditions. |

**Conventions**
- **MUST**: required for the MVP. **SHOULD**: in the MVP unless cut for schedule. **LATER**: deferred.
- **[APPROVED ASSUMPTION]**: an assumption approved by the PO on 2026-12-16 (§14). It is binding unless superseded by an explicit business rule.
- **[R-xx ✔]**: recommendation approved by the PO on 2026-12-16 (§18.2), including any clarification noted there.
- **[D-xx ✔]**: approved decision (§18.1).
- Requirement IDs stay stable across later documents. IDs added in v0.2 are marked *(new)*; IDs added or rewritten in v0.3 are marked *(v0.3)*.

---

## 1. Purpose

This PRD defines **what** STOCKWISE must do for its MVP and **why**. It also sets the MVP boundary and the quality bar. It is not a system design: architecture, data model and API come in deliverables 08–10, after this document is approved.

## 2. Product Overview

### 2.1 Product intent **[D-01 ✔]**
STOCKWISE is a **reference / portfolio implementation** that demonstrates enterprise-grade software engineering: multi-tenancy, authorization, data integrity, auditable business processes and scalable architecture. It is built to enterprise business-logic standards. It does not serve paying tenants, and it carries **no contractual availability, RPO or RTO commitments**. Capacity figures (§12.3) are design and load-test targets. No capacity is claimed as achieved without load-test evidence.

### 2.2 Problem it models
Organizations running purchasing, stock, sales and receivables in disconnected tools end up with untraceable stock differences, approvals bypassed in chat, duplicate payments, and no single view across companies and warehouses.

### 2.3 Product statement
A multi-tenant, multi-company web platform in which every stock change, approval, invoice and payment is a traceable, permission-checked and auditable business record, presented in a restrained monochrome interface built for long daily use.

### 2.4 Goals (MVP)
| # | Goal | Evidence of success |
|---|---|---|
| G1 | **Trustworthy inventory:** quantity *and value* always explainable. | For every item × warehouse, on-hand = sum of posted movements; for every item × company, inventory value = sum of movement values (automated check, 100%). |
| G2 | **Controlled procure-to-pay.** | Every PO above its threshold has a recorded approval; payments settle only posted supplier invoices. |
| G3 | **Controlled order-to-cash.** | Orders reserve only available stock; invoices, credit notes and payments reconcile to customer balances. |
| G4 | **Hard tenant and scope isolation.** | Zero cross-tenant or cross-scope access in the security test suite (IDOR, parameter tampering). |
| G5 | **Full accountability without leaking secrets.** | Every state-changing operation is audited; zero credentials or secrets found in audit records or logs (automated scan). |
| G6 | **Consistent monochrome UX.** | 100% of MVP screens pass the conformance checklist (§11.10) and WCAG 2.2 AA checks. |
| G7 | **Demonstrable engineering evidence.** *(new)* | Each phase gate (§17) produces test reports; load-test results are published against §12.3 targets, including any targets not met. |

### 2.5 Non-goals (MVP)
Full accounting / general ledger · payroll & HR · manufacturing / BOM · advanced CRM · graphical workflow designer · e-Faktur / Coretax integration and tax filing · intercompany transactions and consolidation · multi-currency · native mobile apps · supplier/customer portals · real bank, payment-gateway or other production integrations · tenant subscription billing · contractual SLAs.

## 3. Users and Roles

**[D-07 ✔]** The MVP ships **predefined system roles only**. Tenant-defined custom roles are **LATER**. To make that later step cheap, the permission catalog is designed as discrete, named permissions from the start.

| Role | Typical scope | Primary jobs |
|---|---|---|
| Platform Super Administrator | Platform | Provision, suspend and configure tenants; platform operations. **No standing access to tenant business data** (BR-TEN-07). |
| System / Background Worker | Platform (service identity) | Scheduled jobs, imports, exports, notifications, integrity checks. Every action is attributable to a named service identity. |
| Tenant Owner | Tenant | Accountable owner; full tenant administration; approves support access; cannot be removed by an Administrator. |
| Tenant Administrator | Tenant | Organization structure, users, role assignments, approval matrix, numbering, tax codes, settings. |
| Company Manager | Company or branch | Oversight, approvals within limits, reports. |
| Purchasing Staff | Company or branch | Suppliers, purchase requests, purchase orders, purchase returns. |
| Warehouse Staff | Branch or warehouse | Receiving, issuing, transfers, picking/packing/shipment, counts, bin moves. |
| Sales Staff | Company or branch | Customers, sales orders, sales returns. |
| Finance Staff | Company | Supplier invoices, sales invoices, payments, refunds, credit/debit notes, period lock. |
| Auditor / Read-only | Assigned scope | Read records and audit logs in scope; export if granted; no mutations. |

**Permission model:** access = *permission* ∩ *scope*. A role assignment = (membership, role, scope), where scope ∈ {tenant, company, branch, warehouse}. A user may hold several assignments; each grants its role's permissions **only inside its scope**. The full matrix is deliverable 05.

---

## 4. Organizational, Tenancy and Data-Scope Model

### 4.1 Hierarchy
```
Platform
└── Tenant                                  isolation boundary
    ├── Tenant-shared master data           items, UoM, categories, suppliers, customers, tax codes, payment terms, reason codes
    └── Company                             legal entity; owns transactions, stock value, balances
        ├── Business Unit (optional, flat)  organizational/functional dimension, tagged on documents
        └── Branch (≥ 1; default "Head Office")   operational/geographic location
            └── Warehouse                   stock-holding location
                └── Bin (optional, single level)
```

### 4.2 Branch vs Business Unit *(new; replaces v0.1 assumption A-02)* **[R-01 ✔]**
The two concepts are **not** treated as the same thing:

| | Branch | Business Unit |
|---|---|---|
| Meaning | *Where* the company operates: a physical/geographic place (e.g., "Cabang Surabaya"). | *Which part of the organization* a transaction belongs to: a functional or commercial division (e.g., "Retail", "Projects", "Spare Parts"). |
| Structure | Part of the location hierarchy: Company → Branch → Warehouse. Every company has ≥ 1 branch (an auto-created default "Head Office"). | **Optional**, flat list per company. Not part of the location hierarchy, no parent/child in MVP. |
| Carries | **Branch code** (internal operational ID), address, timezone override (optional), document-numbering prefix option, and an optional link to a **Tax Business Location** (holds the NITKU, §4.2a). | Code, name, manager (optional). |
| On documents | **Mandatory** on every transactional document (inherited from warehouse or user default). | **Optional** header tag on PR, PO, SO, invoices, notes, payments, issues and adjustments. A company setting can make it mandatory. |
| Access scope (MVP) | **Yes**: roles can be scoped to a branch. | **No**: reporting/analysis dimension only. BU-scoped access is LATER. |
| Reporting | Filter and group by branch. | Filter and group by BU (e.g., sales by BU). |

*Why:* branch-based scoping covers the main access needs (staff see their location). Adding BU as a second access axis would double the permission test surface, and the MVP doesn't need it. Keeping BU as a tag preserves the analytical value and leaves room to make it a scope later.

### 4.2a Operational identifiers vs tax identifiers *(v0.3)*
Operational structure and tax registration are **separate models** that are linked, not merged:

| Concept | Identifier | Owned by | Purpose |
|---|---|---|---|
| Company | Company code (internal) + **NPWP** (16-digit, the taxpayer identity) | Company | Legal/tax entity |
| Branch | **Branch code** (internal, tenant-defined, e.g. `SBY-01`) | Company | Operations, access scope, reporting |
| **Tax Business Location** (*Tempat Kegiatan Usaha*) | **NITKU** (22-digit) | Company | Tax registration of a place of business; printed on tax-relevant documents |

- A branch **may** link to one Tax Business Location. Several branches may share one (e.g., two operational branches registered under one place of business), and a branch without its own link uses the company's head-office Tax Business Location.
- The branch code is never used as, derived from or validated against the NITKU. The NITKU is never used as an operational key.
- The tax location on a posted document is snapshotted with the document (§9B), so later re-linking a branch does not alter history.

### 4.3 Entity ownership
| Entity | Owner | Key rules |
|---|---|---|
| Tenant | Platform | Status ACTIVE / SUSPENDED / CLOSED. |
| Company | Tenant | Base currency (default **IDR**, fixed after the first posting) **[D-03 ✔]**, locale, timezone (default **Asia/Jakarta**) **[D-04 ✔]**, tax identity, numbering, period lock date. |
| Branch | Company | ≥ 1 per company; deactivation blocked while it has active warehouses or open documents. |
| Tax Business Location *(v0.3)* | Company | Holds NITKU, address and registration status; ≥ 1 for a company with an NPWP (head office). |
| Business Unit | Company | Optional; deactivation blocks new tagging, keeps history. |
| Warehouse | **Exactly one branch** (therefore one company) **[R-02 ✔]** | Not shared across companies or branches. |
| Bin | Warehouse | Optional, single level, e.g. *Warehouse Surabaya → Rack A → Bin A-01*, where "Rack A" is a **descriptive grouping label** on the bin, not a separate level **[D-05 ✔]**. A warehouse without bins uses one implicit default location. |
| User | Platform (global identity) | One login, one credential set, one MFA enrollment across all tenants. |
| Membership | User × Tenant | INVITED / ACTIVE / DISABLED; holds role assignments. |

### 4.4 Data-scope model *(new)*
| Data class | Examples | Owned at | Visibility / write rule |
|---|---|---|---|
| **Platform data** | User identities, tenant registry, platform settings | Platform | Platform roles only; users see their own identity. |
| **Tenant-shared master data** | Items, UoM, categories, suppliers, customers, tax codes, payment terms, reason codes | Tenant | Defined once per tenant. **Enabled per company**, and a company may only reference records enabled for it. Write permission is tenant-scoped (Tenant Admin or granted master-data permission). |
| **Company-specific master settings** | Item × company (enabled, default tax code, sales/purchase flags), supplier × company (terms, enabled, AP balance), customer × company (price list, credit limit, terms, AR balance), price lists, numbering, approval matrix, period lock | Company | Visible and editable only within that company's scope. |
| **Company-owned transactions** | PR, PO, receipts, supplier invoices, SO, shipments, invoices, notes, payments, refunds, transfers, issues, adjustments, counts | Company (+ mandatory branch, optional BU) | Every document carries tenant, company and branch. All lines, warehouses, counterparties and items it references must belong to (or be enabled for) the **same company**. |
| **Warehouse-level inventory** | Stock balances (item × warehouse × bin), movements, reservations, reorder levels, count sheets | Warehouse (within company) | Readable and writable by warehouse- or branch-scoped roles for that warehouse; company-scoped roles see all the company's warehouses. |
| **Company-level valuation** | Moving-average cost and inventory value per item × company | Company | Not split by warehouse (§9A). Cost visibility needs a dedicated `view_cost` permission **[APPROVED ASSUMPTION]**. |
| **Organizational reporting scope** | Reports and dashboards | Derived | A report returns only data inside the caller's scopes. Cross-company totals are available only to tenant-scoped roles and are labelled **"combined"**, never "consolidated" (no intercompany elimination). Quantities may be combined across companies; **values are combined only when all companies share the same base currency**. |

**Enforcement:** scope checks are performed by the backend on every read, write, export and background job. IDs in requests are selectors that the server validates, never proof of access (BR-TEN-02, BR-TEN-04).

**Active context:** a user works in one active tenant and one active company at a time, always visible in the top bar (§11.4). Switching context is explicit.

---

## 5. Scope

### 5.1 MVP (in scope)
Multi-tenant org structure · multi-company · branches, optional business units, warehouses, optional single-level bins · membership, invitations, predefined roles with tenant/company/branch/warehouse scopes · MFA with recovery · item master (inventory, non-inventory, service), UoM conversions, price lists, effective-dated tax codes · stock ledger (on-hand, reserved, available, in-transit) · moving-weighted-average valuation · PR, PO, 3-level sequential approval matrix · goods receipt including partial · supplier invoices · supplier payments · SO with reservation and backorders · pick, pack, ship · sales invoices from shipped quantities · customer payments with allocation · simplified credit and debit notes · refunds as separate transactions · stock issue, transfer, adjustment, opname, bin moves · sales and purchase returns · period lock · notifications (in-app + email) · CSV import · attachments · dashboards and report catalog · audit log with redaction · EN and ID UI · monochrome design system with optional dark theme.

### 5.2 Deferred (LATER)
Full GL · lot/batch/serial/expiry tracking · multi-level bins · multi-currency · negative inventory option · tenant-defined custom roles · BU-scoped access · parallel approvals · auto-replenishment · portals · SSO/SCIM · workflow designer · intercompany · e-Faktur / Coretax integration · native mobile · production integrations · BI builder · landed cost · FIFO / standard costing · down payments / pro-forma invoicing.

**Extension points kept open for lot/serial/expiry (D-05):** the stock movement and balance keys are designed to accept an optional *tracking dimension* (lot or serial ID) later without changing the ledger's meaning. Items carry a `tracking_mode` attribute fixed to `NONE` in the MVP. Picking and counting UIs reserve space for a tracking column. Valuation remains per item × company, independent of lots.

### 5.3 Item types
| Behavior | Inventory | Non-inventory | Service |
|---|---|---|---|
| Purchasable / sellable | Yes / Yes | Yes / Yes | Yes / Yes |
| In stock ledger, reservable, valued | **Yes** | No | No |
| Receipt before supplier-invoice match | Required | Optional | No |
| Invoicing basis (sales) | **Shipped quantity only [D-09 ✔]** | Ordered quantity | Ordered quantity |
| Cost treatment | Moving weighted average (§9A) | Expensed at purchase (reported, no stock value) | n/a |

---

## 6. Universal Document Lifecycle

```
DRAFT ──submit──> PENDING APPROVAL ──approve (all levels)──> APPROVED ──post/execute──> POSTED / COMPLETED
  │                    │  └──reject (any level)──> REJECTED (terminal; can be copied to a new draft)
  │                    └──withdraw──> DRAFT
  └──cancel──> CANCELLED (terminal)
POSTED ──reverse──> REVERSED (original kept; linked reversal document created)
```
- No applicable approval tier → auto-approved, recorded as "auto-approved by policy *vN*".
- Editing only in DRAFT.
- **Posting** is the only transition that changes stock quantity, stock value or AR/AP balances. It is atomic and idempotent (BR-REL-01..03).
- Every transition records actor, timestamp, from → to, and reason (mandatory for reject, cancel, reverse, void).
- Posting date must be after the company period lock date **[D-13 ✔]**.

**Canonical status codes** (stored as codes, displayed as localized uppercase labels, never color-coded): DRAFT · PENDING_APPROVAL · APPROVED · REJECTED · IN_PROGRESS · PARTIALLY_RECEIVED · RECEIVED · PARTIALLY_SHIPPED · SHIPPED · IN_TRANSIT · BACKORDERED · POSTED · COMPLETED · CLOSED · CANCELLED · REVERSED · VOID · UNPAID · PARTIALLY_PAID · PAID · OVERDUE · APPLIED · PARTIALLY_APPLIED.

---

## 7. Functional Requirements by Module

### 7.1 Organization Management (ORG)
| ID | Requirement | Pri |
|---|---|---|
| ORG-01 | Platform admin provisions a tenant and issues the initial Tenant Owner invitation (no self-service signup) **[D-10 ✔]**. | MUST |
| ORG-02 | Tenant admin manages companies, branches, business units, warehouses and bins; deactivation is blocked while open documents or non-zero stock exist. | MUST |
| ORG-03 | Company settings: legal name, Indonesian identity fields (§12.6), address, base currency (default IDR), locale, timezone (Asia/Jakarta / Asia/Makassar / Asia/Jayapura), fiscal year start, numbering sequences, period lock date. | MUST |
| ORG-04 | Platform admin suspends/reactivates a tenant. Suspended: authorized Tenant Owner/Admin keep read-only access and data export; all members lose the ability to create, submit, approve or post **[D-14 ✔]**. | MUST |
| ORG-05 | Settings: approval matrix, over-receipt tolerance (default 0%), reservation expiry (default **off**) **[D-12 ✔]**, default payment terms, BU-mandatory flag. | MUST |
| ORG-06 | Full tenant data export (machine-readable) on Owner request, also available during suspension. | MUST |
| ORG-07 | Each company auto-creates a default branch "Head Office". *(new)* | MUST |
| ORG-08 | Tenant closure with retention period before purge. | LATER |

### 7.2 Product & Master Data (MDM)
| ID | Requirement | Pri |
|---|---|---|
| MDM-01 | Item master: code (unique per tenant), name, type, category, base UoM, `tracking_mode` (= NONE in MVP), status, sellable/purchasable flags. | MUST |
| MDM-02 | UoM conversions per item; the ledger stores base UoM; quantity precision per UoM. | MUST |
| MDM-03 | Items, suppliers and customers are tenant-shared and enabled per company (§4.4). | MUST |
| MDM-04 | Price lists per company, with validity period, tax-inclusive or tax-exclusive flag, and customer assignment. | MUST |
| MDM-05 | *(revised v0.3)* **Configurable tax rules**: tax codes with effective-dated versions (method, statutory rate, taxable-base factor, specified percentage), item tax categories and a determination table (§9B). Rates, factors and formulas are data, never code. | MUST |
| MDM-06 | Payment terms master. | MUST |
| MDM-07 | Reason codes for adjustments, returns, notes, cancellations, write-offs. | MUST |
| MDM-08 | CSV import with dry-run validation report for items, customers, suppliers, price lists, bins, opening stock. | MUST |
| MDM-09 | Barcode(s) per item and UoM. | SHOULD |
| MDM-10 | An item used in any posted document cannot change type, base UoM or tracking mode. | MUST |
| MDM-11 | Variants / attribute matrix. | LATER |

### 7.3 Inventory Management (INV)
| ID | Requirement | Pri |
|---|---|---|
| INV-01 | Immutable stock movement ledger; each movement carries quantity, **unit cost and value** (§9A), and links to its source document line. | MUST |
| INV-02 | Balances per item × warehouse × bin: on-hand, reserved, available; in-transit per company. | MUST |
| INV-03 | Stock issue with reason code; approval by value tier. | MUST |
| INV-04 | Stock adjustment (+/−) with reason; approval by quantity/value tier. | MUST |
| INV-05 | Stock opname: plan → freeze → count (optionally blind) → review variances → approve → post adjustment. | MUST |
| INV-06 | Opening stock document with entered unit cost, posted once per item × warehouse. | MUST |
| INV-07 | Moving-weighted-average cost per item × company, maintained per §9A **[D-02 ✔]**. | MUST |
| INV-08 | Stock card with running quantity, plus a valuation card with running value and average cost. | MUST |
| INV-09 | Reorder level per item × warehouse; "below reorder level" report. | SHOULD |
| INV-10 | Negative quantity and negative value are rejected in all postings. | MUST |
| INV-11 | Lot/batch/serial/expiry tracking (extension points in §5.2). | LATER |

### 7.4 Warehouse Management (WHS)
| ID | Requirement | Pri |
|---|---|---|
| WHS-01 | Goods receipt against an approved PO; partial quantities; per-line bin. | MUST |
| WHS-02 | Two-step transfer (dispatch / receive) within one company, partial receipt, discrepancy → loss adjustment. | MUST |
| WHS-03 | Pick list from confirmed SO lines per warehouse, with suggested bins and picked quantities. | MUST |
| WHS-04 | Packing into packages. | SHOULD |
| WHS-05 | Shipment posting decreases on-hand and consumes the reservation. | MUST |
| WHS-06 | Optional single-level bins; bin-to-bin move document (no value change). | MUST |
| WHS-07 | Handheld-optimized task screens (receive, pick, count, bin move); keyboard-wedge barcode input. | SHOULD |
| WHS-08 | Opname freeze blocks movements of the items/bins being counted. | MUST |

### 7.5 Supplier Management (SUP)
| ID | Requirement | Pri |
|---|---|---|
| SUP-01 | Supplier master: code, legal name, Indonesian tax identity (§12.6), contacts, addresses, payment terms, status ACTIVE / ON_HOLD / INACTIVE. Currency is always the company base currency in the MVP. | MUST |
| SUP-02 | Tenant-shared, enabled per company. | MUST |
| SUP-03 | ON_HOLD blocks new POs and payments; INACTIVE blocks all new documents. | MUST |
| SUP-04 | Supplier statement: invoices, debit notes, payments, refunds received, open balance, aging. | MUST |
| SUP-05 | Bank-detail changes need second-person confirmation; bank account numbers are masked in UI and audit (§12.1). | SHOULD |

### 7.6 Purchasing Management (PUR)
| ID | Requirement | Pri |
|---|---|---|
| PUR-01 | Purchase request with approval per matrix. | MUST |
| PUR-02 | Convert approved PR lines into PO lines; PR tracks ordered qty. | MUST |
| PUR-03 | PO: ACTIVE supplier enabled for the company; lines with qty/UoM/unit price/tax code; approval by total amount, up to 3 sequential levels **[D-06 ✔]**. | MUST |
| PUR-04 | Approved PO changes via revision; re-approval if the amount moves above the approved tier. | SHOULD |
| PUR-05 | Over-receipt beyond tolerance (default 0%) rejected. | MUST |
| PUR-06 | Short-close remaining PO quantity with reason. | MUST |
| PUR-07 | Supplier invoice matched to PO/receipts, with its own tax snapshot. Quantity or price mismatch requires Finance override; price differences are reported as purchase price variance (PPV) and **do not revalue inventory** **[R-04 ✔]**. | MUST |
| PUR-08 | Purchase return of received quantities; stock relieved per §9A; generates a supplier debit note. | MUST |
| PUR-09 | Reports: open PO, received-not-invoiced, PPV. | MUST |

### 7.7 Sales Management (SAL)
| ID | Requirement | Pri |
|---|---|---|
| SAL-01 | SO with ACTIVE customer; server-computed prices from price list, quantity and permitted discount. | MUST |
| SAL-02 | Client prices never trusted; price, discount, tax and totals snapshotted at confirmation. | MUST |
| SAL-03 | Over-limit discount or credit → approval. | MUST |
| SAL-04 | Confirmation reserves available stock; any shortfall becomes an **unreserved backorder** quantity on that line **[D-12 ✔]**. | MUST |
| SAL-05 | Backorder allocation: when stock arrives, permitted users reserve backorders explicitly (oldest-first suggestion). *(new)* | MUST |
| SAL-06 | Cancellation releases reservations atomically. | MUST |
| SAL-07 | Optional reservation expiry, **disabled by default**; when enabled, the background worker releases expired reservations. | SHOULD |
| SAL-08 | Partial shipment; SO tracks shipped vs ordered. | MUST |
| SAL-09 | Sales return: authorize → receive → inspect (to sellable or non-sellable bin/warehouse) → customer credit note. | MUST |
| SAL-10 | Quotations. | LATER |

### 7.8 Customer Management (CUS)
| ID | Requirement | Pri |
|---|---|---|
| CUS-01 | Customer master: code, name, type (business / individual), Indonesian tax identity (§12.6), contacts, addresses, price list, terms, credit limit, status. | MUST |
| CUS-02 | Credit check (open AR + confirmed unshipped orders − unapplied credits) vs limit; WARN or BLOCK. | SHOULD |
| CUS-03 | Customer statement and AR aging. | MUST |
| CUS-04 | Customer groups. | SHOULD |

### 7.9 Basic Finance Operations (FIN) — AR/AP sub-ledger only, no GL **[D-08 ✔]**
| ID | Requirement | Pri |
|---|---|---|
| FIN-01 | Sales invoice: inventory lines **only from posted shipments**; service/non-inventory lines from SO or directly. Posting increases AR. | MUST |
| FIN-02 | Customer payment with allocation across invoices; unallocated amount stays as customer credit. | MUST |
| FIN-03 | Supplier payment with allocation across posted supplier invoices. | MUST |
| FIN-04 | Duplicate protection: idempotency key per submission + probable-duplicate warning on (counterparty, reference, amount, date). | MUST |
| FIN-05 | Posted payments corrected only by reversal with reason; allocations can be undone/redone with audit. | MUST |
| FIN-06 | **Customer credit note:** source = a sales return **or** an approved correction of a posted sales invoice (price, quantity, tax). Must reference the source invoice (and return, when applicable). Reduces AR when applied to an invoice, or becomes customer credit. Approval per matrix. | MUST |
| FIN-07 | **Supplier debit note:** source = a purchase return **or** an approved correction of a posted supplier invoice. Must reference the source supplier invoice (and return). Reduces AP when applied, or becomes a supplier credit (amount receivable from the supplier). | MUST |
| FIN-08 | **Refunds as separate transactions** *(new)*: *customer refund* (money paid out) settles customer credit; *supplier refund received* (money in) settles supplier credit. Each is a posted financial document with amount, date, method, reference and allocation to the credit it settles. No bank or gateway integration. | MUST |
| FIN-09 | Note amounts never exceed the referenced document's remaining creditable amount (original − previous notes). | MUST |
| FIN-10 | Invoice void only when nothing has been applied to it; otherwise correct via credit/debit note. | MUST |
| FIN-11 | Small-balance write-off with permission and approval. | SHOULD |
| FIN-12 | Period lock per company **[D-13 ✔]**. | MUST |
| FIN-13 | AR/AP aging, counterparty statements, payment and refund registers, unapplied credits report. | MUST |
| FIN-14 | Line-level tax, tax-inclusive or exclusive, with snapshot (§9B). | MUST |
| FIN-15 | GL, journals, bank reconciliation. | LATER |

### 7.10 Reports & Analytics (RPT)
**MVP catalog** (scope-filtered per §4.4, server-side paginated, CSV export with permission):

| Area | Reports |
|---|---|
| Inventory | Stock on hand (qty, value) · Stock card · Valuation card (running avg cost) · Available vs reserved · In-transit · Below reorder · Opname variance · Adjustment register · Stock by bin |
| Purchasing | Open PR/PO · PO vs receipt · Received not invoiced · Purchase price variance · Purchases by supplier/item/period/BU · Purchase returns |
| Sales | Open SO and backorders · Sales by customer/item/period/branch/BU · Shipment register · Sales returns · Gross margin (moving-average COGS) |
| Finance | AR/AP aging · Statements · Payment & refund registers · Credit/debit note registers · Unapplied credits · Tax summary by tax code and period (informational, not a filing) |
| Control | Approval history · Pending approvals · Audit log search · Integrity-check results |

| ID | Requirement | Pri |
|---|---|---|
| RPT-01 | Role-specific operational dashboard. | MUST |
| RPT-02 | Filters: company, branch, BU, warehouse, bin, date range, item/category, counterparty, status. | MUST |
| RPT-03 | Large exports as background jobs with notification. | MUST |
| RPT-04 | Saved views per user. | SHOULD |
| RPT-05 | Data freshness shown on dashboards. | MUST |
| RPT-06 | Dates and amounts formatted per company locale; report period boundaries in company timezone. *(new)* | MUST |
| RPT-07 | Scheduled report email. | LATER |

### 7.11 User & Access Management (IAM)
| ID | Requirement | Pri |
|---|---|---|
| IAM-01 | Invite by email with role(s) and scope(s); single-use, expiring invitation. | MUST |
| IAM-02 | Accepting creates or links the global identity; membership becomes ACTIVE on acceptance. | MUST |
| IAM-03 | Role assignment per scope (tenant/company/branch/warehouse); permissions apply only inside their scope. | MUST |
| IAM-04 | Predefined system roles (§3). | MUST |
| IAM-05 | Disabling a membership immediately revokes that user's sessions and tokens for the tenant. | MUST |
| IAM-06 | MFA (TOTP) mandatory for Platform roles, Tenant Owner, Tenant Administrator; optional (tenant may enforce) for others. | MUST |
| IAM-07 | Tenant switcher; no cross-tenant data in one view. | MUST |
| IAM-08 | Approval limits per role per company. | MUST |
| IAM-09 | Password reset: single-use, short-lived email link; never bypasses MFA; revokes other sessions. *(new)* | MUST |
| IAM-10 | User language preference (EN / ID). | MUST |
| IAM-11 | Tenant-defined custom roles. | LATER |
| IAM-12 | SSO (SAML/OIDC), SCIM. | LATER |

#### 7.11A MFA enrollment, recovery and reset *(rewritten v0.3)* **[R-07 ✔]**

MFA belongs to the **global identity**, not to a membership. Resetting it changes the security of every tenant that identity can access, so the reset path depends on the subject's reach and privilege.

**Definitions**
- **Multi-tenant identity**: an identity with an ACTIVE **or INVITED** membership in more than one tenant. A pending invitation counts, because accepting it would extend the reset's effect.
- **Privileged identity**: an identity holding Tenant Owner or Tenant Administrator in any tenant, or any platform role.

| ID | Requirement | Pri |
|---|---|---|
| MFA-01 | **Enrollment:** TOTP authenticator + 10 **single-use recovery codes**, shown once, stored only as salted hashes. Regenerating codes invalidates the whole previous set. | MUST |
| MFA-02 | **Self-service recovery (always available):** a valid recovery code replaces the TOTP step once and is consumed. The user must then re-enroll TOTP before any data access. Each code use triggers a notification (MFA-08) and an audit record. When ≤ 2 codes remain, the user is prompted to regenerate. | MUST |
| MFA-03 | **Path T: tenant-assisted reset.** Allowed **only** when the subject is a **single-tenant, non-privileged** identity (no other ACTIVE or INVITED membership, and no administrative role in any tenant or on the platform). Performed by a Tenant Owner or Tenant Administrator of that tenant. | MUST |
| MFA-04 | **Path P: platform-controlled reset.** **Mandatory** for every multi-tenant identity and every privileged identity. **Tenant administrators can never reset the MFA of a multi-tenant identity**; the system blocks the action and directs them to Path P. | MUST |
| MFA-05 | **Dual control on Path P:** operator A (Platform Super Administrator) opens the request and records identity verification; operator B, a **different** authorized platform operator, approves. Neither operator can be the subject. An unapproved request expires after 24 hours. Resetting a Platform Super Administrator needs two *other* platform administrators. | MUST |
| MFA-06 | **Identity verification (both paths):** out-of-band verification of the subject before any reset, following the operations runbook. The record captures method, verifier, timestamp and a reference, **not** copies of identity documents (RESTRICTED data is not collected for this purpose). Nobody can reset their own MFA through either assisted path. A reason is mandatory. | MUST |
| MFA-07 | **Effects of any reset (atomic):** (1) TOTP secret deleted; (2) **all previously issued recovery codes invalidated**; (3) **all active sessions and refresh tokens revoked** across every tenant; (4) outstanding password-reset and enrollment tokens cancelled; (5) the identity is locked into re-enrollment. Re-enrollment requires the password **plus** a single-use enrollment link sent to the verified email, valid ≤ 24 hours, so a stolen password alone cannot complete re-enrollment. | MUST |
| MFA-08 | **Verified-channel notification:** the affected user is notified at their **verified** email address for recovery-code use, reset requested, reset completed and re-enrollment. If the email address changed within the last 30 days, the previous verified address is also notified (approved, formerly A-19). For privileged or multi-tenant subjects, the Tenant Owners of every affected tenant are notified as well (notification, not approval, so a reset of an Owner is not blocked by that same Owner). | MUST |
| MFA-09 | **Abuse controls:** recovery-code and reset attempts rate-limited per identity and per IP; repeated failed recovery attempts lock the factor and alert the user and the Tenant Owner(s). | MUST |
| MFA-10 | **Audit (full event, no secrets):** request, verification record, approval or rejection, execution, effects (sessions revoked count, codes invalidated), notifications sent, re-enrollment completed. Each record includes actor(s), subject, path (T/P), reason and affected tenants, **never** TOTP secrets, recovery codes, tokens or links (AUD-06). | MUST |

Workflow W23 (§8) follows the statuses REQUESTED → VERIFIED → APPROVED (Path P only) → COMPLETED → RE-ENROLLED; REJECTED / EXPIRED.

### 7.12 Audit Logs (AUD)
| ID | Requirement | Pri |
|---|---|---|
| AUD-01 | Append-only audit for authentication events, MFA events, membership/role changes, settings, master data, every status transition, posting/reversal, approvals, exports, support-access sessions, period-lock changes, tax-code changes. | MUST |
| AUD-02 | Record: tenant, company, actor (user or service identity; plus "on behalf of" for support sessions), action, entity type & ID, changed fields with before/after (after redaction), UTC timestamp, correlation ID, source IP, user agent. | MUST |
| AUD-03 | No product function edits or deletes audit records. | MUST |
| AUD-04 | Per-record history tab and global search (Auditor, Tenant Admin). | MUST |
| AUD-05 | Retention default **7 years**, aligned with online history (§12.3). Configurable. *Indonesian tax record-keeping rules may require a longer period; verify before any real deployment.* | MUST |
| AUD-06 | **Never stored** in audit records, application logs, traces or error reports: passwords (any form, including hashes), access/refresh/ID tokens, session cookies or IDs, MFA/TOTP secrets, recovery codes, password-reset and invitation tokens, API keys and client secrets, signing/encryption keys, any `Authorization` header. Such events are recorded as facts only (e.g., `password_changed: true`, `mfa_reset: true`). *(new)* | MUST |
| AUD-07 | **Data classification drives redaction** (§12.1 table): RESTRICTED fields are masked in audit diffs and logs; CONFIDENTIAL fields are recorded but readable only with a specific permission. *(new)* | MUST |
| AUD-08 | Redaction happens **before** persistence, through an allow-list of auditable fields per entity. Unknown fields are excluded by default, never included. *(new)* | MUST |
| AUD-09 | Automated test: a secret-pattern scan over audit and log output in CI and in integrity checks; any hit fails the build or alerts operations. *(new)* | MUST |
| AUD-10 | Audit exports apply the same masking; viewing unmasked CONFIDENTIAL values is itself audited. *(new)* | MUST |

---

## 8. Core Workflow Summary

Deliverable 06 documents each workflow in full (initiator, stage owners, data, approvals, transitions, inventory effect, financial effect, audit, exceptions). Valuation effects follow §9A.

| # | Workflow | Initiator → Approver / Executor | Key statuses | Inventory (qty / value) | Financial |
|---|---|---|---|---|---|
| W01 | Tenant onboarding | Platform admin → Tenant Owner accepts | PROVISIONED → ACTIVE | — | — |
| W02 | Company, branch, BU, warehouse, bin setup | Tenant Admin | ACTIVE / INACTIVE | — | Base currency, tax identity, numbering, lock date |
| W03 | User invitation & roles | Tenant Admin → invitee | INVITED → ACTIVE / EXPIRED / REVOKED | — | — |
| W04 | Product registration | Master-data permission | DRAFT → ACTIVE → INACTIVE | — | Default tax code |
| W05 | Purchase request | Staff → matrix approvers (≤ 3 levels) | DRAFT → PENDING_APPROVAL → APPROVED → ORDERED/CLOSED; REJECTED; CANCELLED | — | — |
| W06 | Purchase order | Purchasing → matrix approvers | DRAFT → PENDING_APPROVAL → APPROVED → PARTIALLY_RECEIVED → RECEIVED → CLOSED | — | Commitment (report) |
| W07 | Goods receipt | Warehouse | DRAFT → POSTED; REVERSED | + qty at bin; + value at PO unit cost; avg recalculated | Received-not-invoiced |
| W08 | Supplier invoice | Finance | DRAFT → (PENDING_APPROVAL on mismatch) → POSTED → PARTIALLY_PAID → PAID; VOID | — (PPV reported) | + AP |
| W09 | Supplier payment | Finance → matrix approvers | DRAFT → PENDING_APPROVAL → POSTED; REVERSED | — | − AP |
| W10 | Stock issue | Warehouse → approver by value | DRAFT → PENDING_APPROVAL → POSTED | − qty; − value at current avg | Consumption (report) |
| W11 | Warehouse transfer | Origin warehouse → (approver) → destination | DRAFT → APPROVED → IN_TRANSIT → PARTIALLY_RECEIVED → RECEIVED | Location changes; company value unchanged | — |
| W12 | Reservation | System on SO confirmation | ACTIVE → CONSUMED / RELEASED / EXPIRED | Reserved ↑, available ↓ | — |
| W13 | Sales order | Sales → approver on discount/credit | DRAFT → PENDING_APPROVAL → CONFIRMED → PARTIALLY_SHIPPED → SHIPPED → CLOSED; CANCELLED | Reserve or backorder | Credit exposure |
| W14 | Pick, pack, ship | Warehouse | Pick OPEN → IN_PROGRESS → COMPLETED; Shipment DRAFT → POSTED | − qty, − reserved; − value at avg (COGS) | Enables invoicing |
| W15 | Sales invoice | Finance | DRAFT → POSTED → PARTIALLY_PAID → PAID / OVERDUE; VOID | — | + AR |
| W16 | Customer payment | Finance | DRAFT → POSTED; REVERSED | — | − AR / + customer credit |
| W17 | Stock opname | Warehouse lead → counters → approver | PLANNED → IN_PROGRESS → COUNTED → PENDING_APPROVAL → POSTED | Variance adjustment at avg | Variance value (report) |
| W18 | Stock adjustment | Warehouse → approver | DRAFT → PENDING_APPROVAL → POSTED | ± qty at avg (§9A) | — |
| W19 | Sales return | Sales → approver → Warehouse → Finance | DRAFT → APPROVED → RECEIVED → COMPLETED | + qty; + value at original shipment unit cost | Credit note: − AR or + customer credit |
| W20 | Purchase return | Purchasing → approver → Warehouse → Finance | DRAFT → APPROVED → SHIPPED → COMPLETED | − qty; − value at current avg **[R-05 ✔]** | Debit note: − AP or + supplier credit |
| W21 | Credit / debit note *(added)* | Finance → matrix approvers | DRAFT → PENDING_APPROVAL → POSTED → PARTIALLY_APPLIED → APPLIED; REVERSED | — | − AR / − AP or credit balance |
| W22 | Refund *(added)* | Finance → matrix approvers | DRAFT → PENDING_APPROVAL → POSTED; REVERSED | — | Settles customer or supplier credit |
| W23 | MFA reset *(revised v0.3)* | Path T: Tenant Owner/Admin (single-tenant, non-privileged subject only). Path P: platform operator A + approving operator B | REQUESTED → VERIFIED → APPROVED (Path P) → COMPLETED → RE-ENROLLED; REJECTED / EXPIRED | — | — |
| W24 | Support access *(added)* | Platform admin requests → Tenant Owner approves | REQUESTED → APPROVED → ACTIVE → EXPIRED / REVOKED (≤ 24h) | — | — |

---

## 9. Business Rules (consolidated)

### Tenancy and scope
- **BR-TEN-01** Every business record carries tenant ID set by the server from the authenticated membership.
- **BR-TEN-02** Tenant/company/branch/warehouse IDs in requests are selectors validated against the caller's role assignments, never authorization.
- **BR-TEN-03** Cross-tenant references are rejected.
- **BR-TEN-04** *(revised)* A document's company, branch, warehouses, bins and BU must all belong to the same company. Items, suppliers, customers and tax codes must be tenant records **enabled for that company**. Violations are rejected by the backend.
- **BR-TEN-05** *(revised)* A suspended tenant cannot create, submit, approve, post or reverse. Tenant Owner/Admin keep read-only access and export.
- **BR-TEN-06** Out-of-scope and non-existent records return the same not-found response.
- **BR-TEN-07** *(revised)* Platform admins have no standing access to tenant business data. A support session needs Tenant Owner approval, is **read-only by default** (write needs separate explicit approval), lasts **at most 24 hours**, can be revoked at any time, and every action in it is audited as "platform admin X on behalf of support session Y" **[D-11 ✔]**.
- **BR-TEN-08** *(new)* Every warehouse belongs to exactly one branch; branch scope includes its warehouses.
- **BR-TEN-09** *(new)* A Business Unit is a reporting tag only; it never grants or restricts access in the MVP.

### Inventory (quantity)
- **BR-INV-01** Every quantity change is a stock movement linked to a posted source document.
- **BR-INV-02** Posted movements are immutable; corrections use reversal or adjustment.
- **BR-INV-03** *(revised)* No posting may make on-hand, available or in-transit quantity negative at any level, nor make inventory value negative (C-05: negative stock disabled in MVP, no override).
- **BR-INV-04** Available = on-hand − reserved; a reservation cannot exceed available stock at reservation time.
- **BR-INV-05** Receipts and shipments affect stock only when posted.
- **BR-INV-06** Transfers track origin, destination and in-transit; in-transit is not available.
- **BR-INV-07** Concurrent operations on the same item × warehouse serialize (no lost updates, no double reservation); valuation updates on the same item × company serialize as well.
- **BR-INV-08** Cross-company transfers are rejected.
- **BR-INV-09** *(revised)* Valuation follows §9A.
- **BR-INV-10** *(new)* Bin moves change location only; they never change quantity at warehouse level or value.
- **BR-INV-11** *(v1.0, promoted from A-18)* **Future-dated stock documents are prohibited**: no stock-affecting document may be posted with a document date later than today in the company timezone (VAL-05d).
- **BR-INV-12** *(v1.0, restates VAL-05b)* Back-dated stock posting is rejected if a later-dated posted movement exists for the same item **anywhere across the company's warehouses, bins or in-transit stock**; no automatic historical re-costing is permitted.

### 9A. Inventory valuation — Moving Weighted Average *(new)* **[D-02 ✔]**

**Valuation unit:** item × company. One running state per item × company:
- `Q` = total quantity owned by the company (all its warehouses and bins **plus in-transit**)
- `V` = total inventory value in company base currency
- `AVG` = `V / Q` when `Q > 0`; when `Q = 0`, `V` must be `0` and the **last known AVG** is kept for reference.

**Core invariants**
- **VAL-01** `V` always equals the sum of `value` across all posted movements for that item × company, and `Q` equals the sum of quantities. This is checked daily (NFR-REL-04).
- **VAL-02** `Q ≥ 0` and `V ≥ 0` at all times; `Q = 0 ⇒ V = 0`.
- **VAL-03** Each movement stores `unit_cost` and `value` at posting time. Later postings never alter them.
- **VAL-04** **Incoming** movements change `AVG`; **outgoing** movements leave it unchanged (they leave at current AVG unless a rule below says otherwise).
- **VAL-05** **Sequence** *(rewritten v0.3)* **[R-03 ✔]**: valuation is applied in **posting order**. There is **no historical re-costing** in the MVP. Instead, stock postings that would break the sequence are **rejected** (VAL-05b).
  - **VAL-05a: Two distinct dates.** Every stock-affecting document has:
    - a **document date**: the business/effective date, chosen by the user and interpreted in the company timezone. It is the movement's *effective date*. For transfers, dispatch and receipt each have their own date.
    - a **posting timestamp**: the server-assigned UTC commit time, plus a monotonic **valuation sequence number** per item × company.

    Both are stored on every movement and shown on stock and valuation cards. The valuation order key is (effective date, sequence number).
  - **VAL-05b: Sequence guard.** A stock-affecting posting with effective date **D** is accepted only if, for **every** item × company on the document, **no posted movement has an effective date later than D in any warehouse, bin or in-transit position of that company**. The guard must not inspect only the warehouse(s) involved in the current transaction, because valuation is company-wide. The same date is allowed, ordered by sequence number. This makes posting order and effective-date order always agree, so no existing cost snapshot or running average ever needs recalculating.
  - **VAL-05c: Explicit rejection.** An unsafe back-dated posting is rejected as a whole (no partial posting) with error `VALUATION_SEQUENCE_VIOLATION`. The message lists each blocking item, the latest posted effective date for it, the document that set it, and the earliest acceptable date. Example: *"GR-2026-00045 dated 10 Dec 2026 cannot be posted: item X already has stock movements up to 14 Dec 2026 (SHP-2026-00981). Posting earlier would change costs already used. Use a date on or after 14 Dec 2026."* Draft forms run the same check as a pre-validation warning; the binding check happens at posting.
  - **VAL-05d: Future dates (mandatory, BR-INV-11).** Stock-affecting documents cannot be posted with a document date later than *today* in the company timezone. A future date would block every other posting for those items.
  - **VAL-05e: Order of checks at posting:** period lock (BR-FIN-05) → future-date check → sequence guard → quantity sufficiency (BR-INV-03) → valuation. Reversals take the reversal's own date (normally today) as effective date while reusing the original unit cost (VAL-08).
  - Documents with no stock effect (invoices, payments, notes without returns, refunds) are governed by the period lock only.
- **VAL-06** **Precision and rounding:** unit cost is held at high precision (≥ 6 decimals); movement values are rounded to the currency's minor unit. When an outgoing movement brings `Q` to 0, its value = the remaining `V` (absorbs rounding), so VAL-02 holds. IDR is displayed with 0 decimals by default (locale-driven, not hard-coded) **[R-10 ✔]**.
- **VAL-07** Tax: a recoverable input VAT (company is PKP) is **excluded** from inventory cost; a non-recoverable tax (company not PKP, or tax code flagged non-recoverable) is **included** in unit cost **[APPROVED ASSUMPTION]**.

**Rules per event**

| Event | Q | V | Unit cost used | AVG |
|---|---|---|---|---|
| **Goods receipt** | + q | + q × c | `c` = PO line net unit price (after line discount, excl. recoverable tax), converted to base UoM | Recalculated: `(V + q·c) / (Q + q)` |
| **Opening stock / positive adjustment / opname surplus** | + q | + q × c | Entered cost for opening stock; for adjustments and surplus, current AVG (or last known AVG when Q = 0; if none exists, an entered cost is required, with permission) | Recalculated (unchanged when c = AVG) |
| **Stock issue / negative adjustment / opname shortage** | − q | − q × AVG | Current AVG | Unchanged |
| **Shipment (sale)** | − q | − q × AVG | Current AVG; the value is the line's **COGS**, stored on the shipment line | Unchanged |
| **Warehouse transfer — dispatch** | 0 (moves from warehouse to in-transit) | 0 | Carries current AVG as the transfer's unit cost | Unchanged |
| **Warehouse transfer — receive** | 0 (in-transit → destination) | 0 | Same unit cost as the dispatch | Unchanged |
| **Transfer discrepancy (lost in transit)** | − q (from in-transit) | − q × dispatch unit cost | Dispatch unit cost | Unchanged (recalculated only for rounding when Q → 0) |
| **Bin move** | 0 | 0 | — | Unchanged |
| **Purchase return** **[R-05 ✔]** | − q | − q × AVG | Current AVG. The supplier debit note is valued at the **original purchase price** (financial amount); the difference (original price − AVG) × q is reported as **purchase return variance** | Unchanged |
| **Sales return (with reference to shipment)** | + q | + q × c | `c` = unit cost stored on the **original shipment line** (reverses the original COGS) | Recalculated |
| **Sales return (without reference)** | + q | + q × AVG | Current AVG (or last known); needs a specific permission | Unchanged |
| **Sales return to non-sellable stock** | + q into a non-sellable bin or warehouse | as above | as above | as above. Value stays in inventory until a subsequent issue or adjustment write-off |
| **Supplier invoice price ≠ PO price** **[R-04 ✔]** | 0 | 0 | — | Unchanged; the difference is reported as PPV |

**Reversals**
- **VAL-08** A reversal creates movements with the **same quantity and the same unit cost** as the original, with opposite sign, linked to the original. It never uses the current AVG and never alters the cost snapshot of any earlier movement; historical inventory cost is never silently changed.
- **VAL-09** Reversing an **outgoing** movement (issue, shipment, negative adjustment, purchase return) creates an incoming movement at the original cost. This is always allowed when the period is open, and AVG is recalculated.
- **VAL-10** Reversing an **incoming** movement (receipt, positive adjustment, sales return) is allowed **only if no outgoing valued movement for that item × company has been posted after it** **[R-06 ✔]**, so the exact inverse cannot drive `V` negative or distort AVG. Otherwise the user must use the business document instead (purchase return or negative adjustment), which values at current AVG.
- **VAL-11** Reversal also requires sufficient available quantity at the affected warehouse/bin (BR-INV-03) and an open period (BR-FIN-05).
- **VAL-12** A reversed document and its reversal both stay visible on the stock and valuation cards; neither is deleted.

**Cost traceability** *(v0.3)*
- **VAL-13** Every valued movement stores an immutable **cost calculation record**:
  - valuation sequence number, effective date, posting timestamp, posted by
  - `Q`, `V` and `AVG` **before**
  - quantity, unit cost and value of the movement
  - **cost source**: PO line (receipt), current AVG (issue/shipment/adjustment/purchase return), original shipment line (sales return), reversed movement (reversal), dispatch movement (transfer loss), or entered cost with approver (opening stock / no-history adjustment)
  - rounding residual applied, if any
  - `Q`, `V` and `AVG` **after**
- **VAL-14** The valuation card shows, per row, *how the cost was calculated* from the VAL-13 record, with links to the source documents.
- **VAL-15** Valuation history is append-only. The daily integrity check (NFR-REL-04) replays each item × company stream, verifying that each movement's "before" equals the previous movement's "after" and that the final state equals the stored balance. Every valuation rule in §9A (events, reversals, sequence guard, rounding) is covered by automated tests, including the worked example below as a fixed test fixture.

**Worked example (single company, item X)**

| # | Event | q | Unit cost | Q | V | AVG |
|---|---|---|---|---|---|---|
| 1 | Receipt PO-1 | +10 | 100,000 | 10 | 1,000,000 | 100,000 |
| 2 | Receipt PO-2 | +10 | 130,000 | 20 | 2,300,000 | 115,000 |
| 3 | Shipment SO-1 | −8 | 115,000 | 12 | 1,380,000 | 115,000 |
| 4 | Transfer WH-A → WH-B | 5 | 115,000 | 12 | 1,380,000 | 115,000 |
| 5 | Sales return of SO-1 (2 units) | +2 | 115,000 (original COGS) | 14 | 1,610,000 | 115,000 |
| 6 | Purchase return to PO-2 supplier | −4 | 115,000 (AVG) | 10 | 1,150,000 | 115,000 |
| | Debit note = 4 × 130,000 = 520,000; purchase return variance = 4 × 15,000 = 60,000 (reported) | | | | | |
| 7 | Attempt to reverse receipt PO-1 | — | — | — | — | Rejected by VAL-10 (outgoing movements posted after it) |
| 8 | Attempt to post a new receipt dated *before* step 3's shipment date | — | — | — | — | Rejected by VAL-05b (`VALUATION_SEQUENCE_VIOLATION`, earliest acceptable date shown) |

### Purchasing
- **BR-PUR-01** PO requires an ACTIVE supplier enabled for the company.
- **BR-PUR-02** PO must be APPROVED before receipt.
- **BR-PUR-03** Received ≤ ordered × (1 + tolerance); tolerance default 0%.
- **BR-PUR-04** PO, receipt, supplier invoice, debit note, payment and refund are separate linked records.
- **BR-PUR-05** Supplier invoice inventory quantity ≤ received quantity unless overridden with permission.

### Sales
- **BR-SAL-01** SO requires an ACTIVE customer enabled for the company.
- **BR-SAL-02** Server computes price, discount, tax and totals.
- **BR-SAL-03** Price **and tax** snapshots are frozen at confirmation; invoices take their own snapshot at posting (§9B).
- **BR-SAL-04** Reservation on confirmation is atomic; any shortfall is backordered, unreserved **[D-12 ✔]**.
- **BR-SAL-05** Cancellation releases reservations in the same transaction.
- **BR-SAL-06** Invoice, credit note, payment and refund are separate records.
- **BR-SAL-07** *(new)* Inventory items are invoiced only up to posted shipped quantity minus already-invoiced quantity **[D-09 ✔]**.

### Finance
- **BR-FIN-01** Partial payments and multi-invoice allocation supported; an allocation never exceeds the open balance.
- **BR-FIN-02** *(revised)* Counterparty balance = posted invoices − applied payments − applied credit/debit notes + refunds paid out (customer) / − refunds received (supplier). Every component is traceable to its source document.
- **BR-FIN-03** Idempotent payment and refund submissions; probable duplicates need explicit confirmation.
- **BR-FIN-04** Posted payments, refunds and notes are corrected only by reversal, with a reason.
- **BR-FIN-05** No posting with a date on or before the company period lock date; changing the lock date needs permission and is audited.
- **BR-FIN-06** *(new)* Every credit or debit note references its source invoice (and return, if any); cumulative notes ≤ source amount.
- **BR-FIN-07** *(new)* A refund can only settle an existing credit balance of the same counterparty and company.
- **BR-FIN-08** *(new)* No general-ledger accounts or journals are created; financial effects are expressed as AR/AP open items only.

### 9B. Tax engine: configurable rules and snapshots *(rewritten v0.3)* **[D-03 ✔]**

> **Disclaimer (mandatory in product docs and the About screen):** STOCKWISE is a portfolio implementation. Its tax engine demonstrates configurable, auditable tax calculation. It is **not certified tax-compliance software**, does not produce tax filings, and must not be relied on for statutory reporting. Seeded tax rules are illustrative examples and must be checked against current regulation before any real use.

**Model**
- **BR-TAX-01: Tax rules, not formulas.** Tax behavior is configuration data. A **tax code** (e.g., `PPN-DPP-NL`, `PPN-BT-SECTOR-X`, `PPN-EXEMPT`, `PPN-NOT-COLLECTED`, `ZERO-EXPORT`, `NON-OBJECT`) has one or more **versions**. Each version holds:
  - `calculation_method` (BR-TAX-02)
  - `statutory_rate` (%)
  - `taxable_base_factor`, stored as an exact fraction (numerator/denominator, e.g. 11/12, or 1/1)
  - `specified_percentage` (for fixed-rate methods)
  - recoverable flag (input tax)
  - `effective_from` / `effective_to`
  - applicable **transaction classifications** (BR-TAX-03)
  - optional informational attributes: legal reference text, e-Faktur transaction code

  **No statutory rate, factor or formula exists in application code.**
- **BR-TAX-02: Calculation methods** (closed list in MVP):

| Method | Taxable base (DPP) | Tax amount | Typical use (illustrative) |
|---|---|---|---|
| `STANDARD` | net × taxable_base_factor | DPP × statutory_rate | General VAT; with factor 11/12 for "DPP nilai lain" cases where regulation prescribes it |
| `FIXED_RATE` (*besaran tertentu*) | net × taxable_base_factor (as configured) | net × specified_percentage, where the percentage may itself be defined as a product of components (e.g., sector % × rate × factor) | Sector-specific rules where regulation prescribes a fixed effective percentage |
| `ZERO_RATED` | net | 0 | e.g., exports |
| `EXEMPT` / `NOT_COLLECTED` (*dibebaskan* / *tidak dipungut*) | net (recorded) | 0, with facility reason recorded | Facility-based cases |
| `OUT_OF_SCOPE` (*bukan objek*) | — | none | Non-taxable items or transactions |

- **BR-TAX-03: Transaction classification and determination.** Each line's tax code is determined by a configurable **determination table** keyed by:
  - the item's **tax category** (e.g., general goods, general services, sector-specific categories, exempt goods)
  - the **transaction type** (domestic sale, domestic purchase, export)
  - the **counterparty class** (PKP business, non-PKP business, individual)
  - the selling company's **PKP status**

  The first matching rule by priority wins. A user may override the determined code only with a specific permission; overrides are audited and visible on the document.
- **BR-TAX-04: No universal formula.** The `12% × 11/12` calculation is **one** configured example (method `STANDARD`, rate 12%, factor 11/12), and it applies only to the classifications explicitly mapped to it. Other classifications use their own rules (other factors, fixed-rate methods, zero-rated, exempt or out-of-scope). The demo tenant seeds several categories to prove this.

**Versioning and dates**
- **BR-TAX-05** A version **used by any posted document is immutable**. It can only be end-dated, and a rate or method change creates a new version. Effective periods of versions of the same code may not overlap.
- **BR-TAX-06** The applicable version is selected by the document's **tax date**: the **invoice date** for sales invoices, supplier invoices and notes; for orders, the document date, as a non-binding estimate **[R-10 ✔]**. A credit/debit note correcting an invoice uses the **original invoice line's tax version** (not today's), so the correction reverses exactly what was charged.

**Calculation**
- **BR-TAX-07** Tax-exclusive pricing: tax per BR-TAX-02 on the net amount. Tax-inclusive pricing: the net amount is derived so that net + tax = gross under the line's method (for `STANDARD`: net = gross ÷ (1 + rate × factor)). The engine supports both modes for every method that produces tax.
- **BR-TAX-08** Rounding to the currency minor unit (IDR: whole rupiah). Per-line rounding by default; per-document rounding as a company setting **[APPROVED ASSUMPTION]**.
- **BR-TAX-09** A company that is not PKP cannot charge output VAT: determination yields no VAT code, and manual VAT codes are blocked on its sales documents.

**Snapshots and immutability**
- **BR-TAX-10** On posting, each line stores a **tax snapshot**:
  - tax code, version ID, calculation method, classification matched, override flag
  - statutory rate, taxable base factor, specified percentage
  - inclusive/exclusive mode, net, DPP, tax amount, rounding rule

  The document also stores:
  - tax totals per code
  - a **tax identity snapshot**: seller NPWP and NITKU of the document's Tax Business Location, and buyer or supplier NPWP / NIK / NITKU as they were at posting
- **BR-TAX-11** Posted documents are **never recalculated**, whether a tax code, version, determination rule, price list, counterparty tax identity or company setting changes. **Corrections go only through credit/debit notes**, which carry their own snapshot.
- **BR-TAX-12** Draft documents recalculate when the tax date, lines, counterparty or rules change, and show which rule and version applied.

**Out of MVP scope:** PPnBM (luxury-goods sales tax), VAT-collector (*pemungut*) arrangements, withholding income tax (PPh), import VAT, e-Faktur / Coretax output. The tax summary report is informational and is not a filing.

### Approval and Audit
- **BR-APR-01** *(revised)* Approval matrix per document type × company: ordered amount tiers, each with **1–3 sequential levels** mapped to roles/permissions. No parallel approvals **[D-06 ✔]**.
- **BR-APR-02** Approver must hold the permission, scope and limit at decision time.
- **BR-APR-03** Requester cannot approve own document; one person cannot approve two levels of the same document **[APPROVED ASSUMPTION]**.
- **BR-APR-04** Each decision records actor, timestamp, decision, comment, level and policy version.
- **BR-APR-05** A material change after approval invalidates the approval.
- **BR-AUD-01** Operations in AUD-01 produce append-only, redacted audit records (AUD-06..08).

### Reliability
- **BR-REL-01** Posting is one atomic transaction (ledger, valuation, balances, status).
- **BR-REL-02** Critical commands accept an idempotency key.
- **BR-REL-03** Illegal status transitions are rejected.

---

## 10. Notifications

| ID | Event | Recipient | Channel | Pri |
|---|---|---|---|---|
| NOTIF-01 | Invitation | Invitee | Email | MUST |
| NOTIF-02 | Approval requested / decided / rejected | Approver / requester | In-app + email | MUST |
| NOTIF-03 | Export ready | Requester | In-app | MUST |
| NOTIF-04 | Reservation expired (if enabled) | SO owner | In-app | SHOULD |
| NOTIF-05 | Backorder stock available | SO owner | In-app | MUST |
| NOTIF-06 | MFA recovery code used, MFA reset requested/completed, re-enrollment, password changed | Affected user at verified email (+ previous address per MFA-08; + Tenant Owners for privileged or multi-tenant subjects) | Email | MUST |
| NOTIF-07 | Support access requested / started / ended | Tenant Owners | In-app + email | MUST |

Emails are plain monochrome HTML or text, localized to the recipient's language. Email content never contains secrets beyond single-use links.

---

## 11. UI/UX Requirements — Minimalist Monochrome Enterprise Design System (MANDATORY, all phases)

Unchanged in substance from v0.1. Approved decisions D-04 and D-15 are now applied. Deliverable 07 expands it into component specifications.

### 11.1 Principles
1. **Monochrome only:** #FFFFFF and #000000 are the only base colors.
2. **Hierarchy without hue:** contrast, weight, size, spacing, borders, dividers, surface level, icons, position.
3. **Function first:** no decoration.
4. **Density with legibility.**
5. **One system across all modules and phases.**

### 11.2 Color tokens (light theme, default)
| Token | Value | Use | Contrast on white |
|---|---|---|---|
| `ink-100` | #000000 | Primary text, primary buttons, strong borders | 21:1 |
| `ink-64` | rgba(0,0,0,0.64) ≈ #5C5C5C | Secondary text, metadata | ≈ 6.7:1 |
| `ink-48` | rgba(0,0,0,0.48) ≈ #858585 | Minimum for control borders and meaningful icons | ≈ 3.7:1 |
| `ink-38` | rgba(0,0,0,0.38) | Disabled only | — |
| `ink-12` | rgba(0,0,0,0.12) | Dividers | — |
| `ink-04` | rgba(0,0,0,0.04) | Hover/row highlight | — |
| `paper-100` | #FFFFFF | Background, text on black | — |

Information-bearing text ≥ `ink-64`; interactive boundaries ≥ `ink-48`. One neutral overlay shadow (black ≤ 16%). Radius 0–2 px.

### 11.3 Dark theme (optional)
Strict inversion: black or near-black surfaces, white-opacity tokens at the same steps, white primary buttons with black text, same contrast minimums, no accents. Light is the default; per-user preference.

### 11.4 Layout
- **App shell:** sidebar (≈ 240 px, collapsible), top bar, content.
- **Sidebar [D-15 ✔]:** black surface, white text and icons; the **selected item is a white block with black text**; hover = white at 12% on black; group labels white at 64%.
- **Top bar:** active **Tenant › Company › Branch**, global search, language switch (EN / ID), notifications, user menu.
- **Role-specific navigation**, grouped Operations / Purchasing / Sales / Inventory / Finance / Reports / Administration.
- **Page header:** breadcrumb · title · document number + status · one black primary action · outlined secondary actions · overflow.
- **Document page:** header → summary → lines → right-aligned totals (incl. tax summary per code) → tabs: Activity / Approvals / Attachments / Audit history.
- **Spacing:** 4 px grid (4/8/12/16/24/32/48). Cards only for dashboard KPIs.
- **Responsive:** desktop-first back office (optimal ≥ 1280, usable ≥ 1024); task layouts for warehouse flows and approvals at ≥ 360 px; narrow tables collapse to stacked rows.

### 11.5 Typography
One open-license sans-serif with tabular numerals and full Latin coverage for Bahasa Indonesia (candidates: Inter, IBM Plex Sans; final pick in 07). Scale: page title 20/28 semibold · section 16/24 semibold · body 14/20 · table header 12/16 semibold uppercase +0.04em · metadata 12/16 `ink-64` · numerals tabular, right-aligned · KPI ≤ 28 px.

### 11.6 Status, feedback and destructive actions (no color semantics)
| Class | Example status codes | Treatment |
|---|---|---|
| Not started | DRAFT | Dashed 1 px outline, `ink-64` text, ○ |
| Waiting / in progress | PENDING_APPROVAL, IN_PROGRESS, IN_TRANSIT, PARTIALLY_*, BACKORDERED | Solid 1 px outline, black text, ◐ |
| Done | APPROVED, POSTED, COMPLETED, RECEIVED, PAID, APPLIED, CLOSED | Solid black fill, white text, ● |
| Stopped | REJECTED, CANCELLED, REVERSED, VOID | Solid 1 px outline, black text, ✕ |
| Attention | OVERDUE, BELOW_REORDER, MISMATCH | 2 px outline, bold text, ! |

- Labels are localized (e.g., APPROVED / DISETUJUI); the shape class is identical across languages.
- Errors: 2 px black field border, ! icon, message below the field, top-of-form error summary, ARIA wiring.
- Success: toast with ✓ and explicit text. Destructive actions: explicit verb, consequence dialog, mandatory reason, typed confirmation for tenant-level actions. Warnings: bordered notice with ! and explicit decision.

### 11.7 Data tables
Server-side pagination/sort/filter (25/50/100) · sticky header, frozen key column · resizable/hideable columns with saved layout · Comfortable (~44 px) and Compact (~32 px) density · `ink-12` dividers, `ink-04` hover, selected = 2 px black left rule · numerals right-aligned, tabular · filter bar + "All filters" panel + outlined chips · black bulk-action bar · defined empty/loading/error/no-permission states.

### 11.8 Forms
Labels above fields · required "*" · borders ≥ `ink-48`, 2 px black on focus · visible 2 px focus ring with offset · keyboard-only line entry · server-calculated fields (price, tax, totals) marked read-only and refreshed after validation · tax line shows code + version + rate · unsaved-changes guard.

### 11.9 Charts
Black/white/outline marks · series by fill pattern (solid, hatch, dots, outline) or line style (solid, dashed, dotted, dash-dot) + markers · ≤ 4 series, otherwise small multiples or a table · no pie/donut in MVP · direct labels + legend · mandatory axis labels and units · `ink-12` gridlines · no 3D, gradients or decorative animation · "View as table" alternative.

### 11.10 Conformance checklist (gate for every phase)
1. Only #FFF/#000 + opacity tokens (automated style lint).
2. Every status has a text label and follows §11.6.
3. Text ≥ 4.5:1 (large ≥ 3:1); boundaries/meaningful icons ≥ 3:1.
4. Full keyboard operability, visible focus.
5. Shell, header, table, form and filter patterns match §11.4–11.8.
6. No gradients, glows, colored shadows, illustrations or glassmorphism.
7. Charts pass §11.9.
8. Verified at 360 / 768 / 1280 / 1920 px.
9. *(new)* Verified in **both EN and ID**: no truncated labels, since Bahasa labels are often longer, and layouts must tolerate roughly +30% text length.

### 11.11 Accessibility
WCAG 2.2 AA; the page language attribute follows the active UI language.

---

## 12. Non-Functional Requirements

### 12.1 Security
| ID | Requirement |
|---|---|
| NFR-SEC-01 | Backend-enforced tenant isolation on every read/write; DB-level row isolation evaluated as defense in depth in deliverable 08. |
| NFR-SEC-02 | Server-side RBAC + scope check on every endpoint and job; deny by default. |
| NFR-SEC-03 | IDOR protection; automated tests per resource type and per scope level (tenant, company, branch, warehouse). |
| NFR-SEC-04 | Authentication: adaptive password hashing; breached-password screening; throttling and lockout following current NIST SP 800-63B guidance; MFA per IAM-06 and §7.11A. |
| NFR-SEC-05 | Sessions: secure, HTTP-only cookies or equivalent; idle and absolute timeouts (values decided in deliverable 11); revocation on membership disable, password change, MFA reset. |
| NFR-SEC-06 | Server-side input validation (type, range, reference, scope, state); output encoding. |
| NFR-SEC-07 | Rate limiting per user, tenant and IP on auth, MFA recovery, exports and reports. |
| NFR-SEC-08 | Secrets in a secret store, never in code, client bundles, logs or audit; rotation supported. |
| NFR-SEC-09 | TLS in transit; encryption at rest for databases, backups, attachments. |
| NFR-SEC-10 | Verification target: OWASP ASVS Level 2 **[APPROVED ASSUMPTION]**. |
| NFR-SEC-11 | *(new)* **Data classification and handling:** |

| Class | Examples | Audit / log treatment | UI treatment |
|---|---|---|---|
| **SECRET** | Passwords, hashes, tokens, session IDs, MFA secrets, recovery codes, reset/invite tokens, API keys, keys, Authorization headers | **Never stored** in audit, logs or traces (AUD-06); event recorded as a fact only | Never displayed after creation |
| **RESTRICTED** (personal / financial identifiers) | Bank account numbers, NIK (national ID), individual NPWP (equal to NIK), personal phone/email of individual customers, home addresses | **Masked** in audit diffs and logs (e.g., `••••••1234`); diff shows "changed", not values | Masked by default; reveal needs permission and is audited |
| **CONFIDENTIAL** (business-sensitive) | Unit cost, inventory value, margins, credit limits, supplier prices | Stored in audit, readable only with a matching permission (e.g., `view_cost`) | Hidden from roles without permission |
| **INTERNAL** | Other business data | Stored in full | Normal |

Personal data handling is designed with Indonesia's Personal Data Protection Law (UU No. 27/2022) in mind. Formal compliance assessment is out of portfolio scope.

### 12.2 Reliability and integrity
| ID | Requirement |
|---|---|
| NFR-REL-01 | Atomic posting; concurrency control on stock balances, valuation state and document status. |
| NFR-REL-02 | Idempotent critical commands; duplicate-submit protection. |
| NFR-REL-03 | Retry-safe background jobs. |
| NFR-REL-04 | Daily integrity checks: quantity ledger = balances; valuation ledger = V per item × company (VAL-01/02); AR/AP open items = counterparty balances; secret-pattern scan of audit/log output (AUD-09). |
| NFR-REL-05 | *(revised)* **Backup and restore procedures documented and tested** (a restore drill is part of the P4 gate). No RPO/RTO or availability commitments (portfolio scope) **[D-01 ✔]**. |
| NFR-REL-06 | All status transitions traceable. |

### 12.3 Performance and scalability — **design and load-test targets, not guarantees** **[D-01 ✔]**
| ID | Requirement |
|---|---|
| NFR-PERF-01 | Server-side pagination, sorting and filtering for all lists and reports; no unbounded queries. |
| NFR-PERF-02 | Index strategy designed for tenant + company + date + status access paths. |
| NFR-PERF-03 | Heavy work (exports, imports, large reports, reservation expiry, integrity checks) runs as background jobs. |
| NFR-PERF-04 | Stateless, horizontally scalable application tier. |
| NFR-PERF-05 | Reporting isolated from posting (replica or read model). |
| NFR-PERF-06 | Partition/archive strategy for ledger and audit history (7 years online). |
| NFR-PERF-07 | Per-tenant rate and job quotas against noisy neighbors. |

| Dimension | Target (design / test) |
|---|---|
| Tenants | 10 (initial demonstration); 100 (future scenario) |
| Companies per tenant | 20 |
| Warehouses per company | 50 |
| Named / concurrent users per tenant | 1,000 / 200 |
| Active items per tenant | 100,000 |
| Stock movements per tenant per day | 50,000 |
| Online history | 7 years |
| Interactive latency targets | Defined in deliverable 11 and verified by load test |
| Availability, RPO, RTO | **Out of portfolio scope** |

**Claim policy:** documentation and demos may only state capacities backed by a recorded load test (dataset size, hardware, results). Untested targets are labelled "design target".

### 12.4 Usability
| ID | Requirement |
|---|---|
| NFR-USA-01 | Responsive layouts per §11.4. |
| NFR-USA-02 | Consistent monochrome design system per §11 on every screen. |
| NFR-USA-03 | Actionable validation messages in the user's language, naming the field and the fix. |
| NFR-USA-04 | Accessible forms and tables (WCAG 2.2 AA, §11.11). |
| NFR-USA-05 | Role-specific navigation and dashboards. |
| NFR-USA-06 | Keyboard-efficient entry and minimal steps for receive / pick / approve. |

### 12.5 Maintainability and operability
| ID | Requirement |
|---|---|
| NFR-MNT-01 | Structured logging, redacted per NFR-SEC-11, with correlation IDs. |
| NFR-MNT-02 | Metrics and alerting for jobs, integrity checks and errors. |
| NFR-MNT-03 | Feature flags for incremental rollout. |
| NFR-MNT-04 | Versioned schema migrations. |
| NFR-MNT-05 | Versioned API. |
| NFR-MNT-06 | Automated tests at unit, integration (posting, valuation, tax, permissions) and E2E levels. |

### 12.6 Localization and Indonesian requirements *(new)* **[D-04 ✔]**
| ID | Requirement |
|---|---|
| L10N-01 | UI languages: **English (default)** and **Bahasa Indonesia**. All UI strings, validation messages, status labels and emails come from translation resources; no hard-coded UI text. |
| L10N-02 | Company-level locale (number, date, currency formatting) and timezone. Defaults: locale `id-ID`, currency **IDR**, timezone **Asia/Jakarta**; also supported **Asia/Makassar** and **Asia/Jayapura**. Branches may override timezone **[APPROVED ASSUMPTION]**. |
| L10N-03 | User language preference is independent of company locale (an English UI can still show IDR amounts formatted per company locale) **[R-09 ✔]**. |
| L10N-04 | All timestamps are stored in **UTC**; display, date-boundary logic (period lock, aging, report periods, "today") uses the **company timezone**. |
| L10N-05 | No hard-coded formats: use locale-aware formatting for numbers, currency, dates and times. |
| L10N-06 | **Indonesian identity fields** *(revised v0.3)*. Format validation rules (length, digits-only, composition) are held as **configuration**, to be re-verified against current DJP publications at build time. |
| L10N-07 | *(v0.3)* **NPWP and NITKU are separate identifiers** in separate fields, validated separately. A NITKU is never accepted in an NPWP field or vice versa. Where a NITKU embeds an NPWP, the system checks consistency with the owning company's or counterparty's NPWP. |
| L10N-08 | *(v0.3)* **Legacy identifiers** are kept for compatibility: an optional **legacy NPWP (15-digit)** field on companies, suppliers and customers, for imported historical records and cross-reference. It is informational; the 16-digit NPWP is the active identifier on new documents. |
| L10N-09 | *(v0.3)* **Operational IDs are not tax IDs**: branch code, warehouse code and company code are internal identifiers and are never derived from, displayed as, or validated against NPWP/NITKU (§4.2a). |

| Entity | Field | Notes |
|---|---|---|
| Company | **NPWP** (16-digit) | Mandatory for companies with an Indonesian tax registration |
| Company | Legacy NPWP (15-digit) | Optional, informational (L10N-08) |
| Company | PKP status + PKP effective date | Drives output VAT eligibility (BR-TAX-09) |
| Company | NIB (business identification number) | Optional |
| Tax Business Location | **NITKU** (22-digit) | Separate entity linked from branches (§4.2a); head office location mandatory when the company has an NPWP |
| Branch | Branch code (internal) | **Not** a tax identifier |
| Customer / Supplier (business) | NPWP (16-digit), legacy NPWP (optional), PKP flag, NITKU of the transacting location (optional) | Snapshotted on posted tax documents (BR-TAX-10) |
| Customer (individual) | NIK (16-digit) used as tax identity, or none | RESTRICTED: masked (NFR-SEC-11) |
| Address | Province, city/regency, district, postal code | Free text in MVP; reference lists LATER |

*The identity formats above reflect DJP's Coretax-era publications (16-digit NPWP, 22-digit NITKU). Tax calculations follow §9B, including its non-certification disclaimer.*

---

## 13. Success Metrics

| Metric | Target |
|---|---|
| Quantity and valuation reconciliation mismatches | 0 |
| Cross-tenant / cross-scope findings | 0 critical/high |
| Secrets detected in audit/log output | 0 |
| Approved-before-execution rate (policy-covered docs) | 100% |
| Duplicate payments or refunds posted | 0 |
| Posted documents whose tax amounts changed after posting | 0 |
| Design conformance (§11.10) in EN and ID | 100% |
| Load test vs §12.3 targets | Published report per P4 (met / not met) |

## 14. Assumptions Register

| ID | Assumption | Status in v1.0 |
|---|---|---|
| A-01 | Supplier and Customer are records, not users, in MVP. | **Approved** (2026-12-16) |
| A-02 | ~~Branch and Business Unit are one entity type.~~ | **Withdrawn**, replaced by §4.2 / R-01 ✔ |
| A-03 | Items, suppliers, customers, tax codes are tenant-shared and enabled per company. | **Approved** (2026-12-16) |
| A-04 | ~~Warehouse belongs to exactly one branch.~~ | **Closed**, approved as R-02 ✔ |
| A-05 | Transfers only within one company. | **Approved** (2026-12-16) |
| A-06 | Requester cannot approve own document; one person cannot approve two levels. | **Approved** (2026-12-16) |
| A-07 | Keyboard-wedge barcode input only. | **Approved** (2026-12-16) |
| A-08 | Numbering per company × document type × year. | **Approved** (2026-12-16) |
| A-09 | Tenant billing out of scope. | **Approved** (2026-12-16); confirmed by D-01 |
| A-10 | Not-found and forbidden are indistinguishable cross-scope. | **Approved** (2026-12-16) |
| A-11 | OWASP ASVS L2 is the verification target. | **Approved** (2026-12-16) |
| A-12 | Supplier bank-detail changes need second-person confirmation. | **Approved** (2026-12-16) |
| A-13 | PO changes via revisions. | **Approved** (2026-12-16) |
| A-14 | Recoverable input VAT excluded from inventory cost; non-recoverable included. *(new)* | **Approved** (2026-12-16) |
| A-15 | Tax rounding per line by default. *(new)* | **Approved** (2026-12-16) |
| A-16 | Cost visibility needs a `view_cost` permission. *(new)* | **Approved** (2026-12-16) |
| A-17 | Branches may override company timezone. *(new)* | **Approved** (2026-12-16) |
| A-18 | ~~Stock-affecting documents cannot be future-dated.~~ | **Promoted to mandatory business rule BR-INV-11** (v1.0) |
| A-19 | If the verified email changed within 30 days, an MFA reset also notifies the previous address (MFA-08). *(v0.3)* | **Approved** (2026-12-16) |
| A-20 | A pending invitation to another tenant makes an identity "multi-tenant" for MFA reset purposes. *(v0.3)* | **Approved** (2026-12-16) |
| A-21 | Tax determination by item tax category × transaction type × counterparty class × PKP status covers the MVP's classification needs. *(v0.3)* | **Approved** (2026-12-16) |
| A-22 | A supplier ON_HOLD does not block goods receipt against an already approved PO; new POs and new supplier payments stay blocked; status and receipt activity are audited. *(v1.1, raised in 03)* | **Approved** (2026-12-16) |
| A-23 | The company timezone is authoritative for document dates, posting-date interpretation, period locking, valuation sequencing and date-based rules; a branch timezone affects display only (narrows A-17). *(v1.1, raised in 03)* | **Approved** (2026-12-16) |
| A-24 | Shipment requires an ACTIVE reservation; released, expired or inactive reservations are rejected; a new reservation only through an operation that rechecks availability and authorization. *(v1.1, raised in 03)* | **Approved** (2026-12-16) |

## 15. Dependencies and Constraints
Transactional email (a local/dev mail catcher is acceptable for the portfolio) · file storage for attachments and exports · open-license fonts · Indonesian tax identity format rules (verify at build time) · no external financial integrations.

## 16. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Scope creep toward full accounting | Schedule | Sub-ledger boundary (BR-FIN-08). |
| Valuation edge cases (back-dating, reversals, rounding) | Wrong stock value | §9A rules, worked-example test fixtures, daily VAL-01 check. |
| Tax rule changes (e.g., DPP nilai lain and *besaran tertentu* rules per PMK 131/2024 and PMK 11/2025) | Wrong invoices | Configurable rules with methods, classifications, effective-dated versions (§9B); immutable snapshots. |
| Portfolio tax engine mistaken for compliance software | Misuse / credibility | Mandatory non-certification disclaimer (§9B); seeded rules labelled illustrative. |
| Back-dated stock postings blocked in day-to-day use | Usability friction | Early pre-validation warning on drafts; message shows earliest acceptable date (VAL-05c). |
| Isolation defect | Critical | Defense in depth, IDOR suite per scope level, P0 gate. |
| Secrets leaking into audit/logs | Critical | Allow-list auditing, pre-persistence redaction, CI secret scan. |
| MFA reset abused for account takeover | High | Authority matrix, no self-reset, notifications, rate limits, audit (§7.11A). |
| Overstating capacity in portfolio material | Credibility | Claim policy (§12.3). |
| Monochrome legibility in dense tables | Usability | Shape + icon + label system; testing in EN and ID. |
| Twelve modules at once | Delivery | Phased P0–P4, each a coherent testable capability. |

## 17. Release Phasing (retained; detailed in deliverable 12)

> **v1.2:** Delivery follows the PO-directed [Delivery Phase Strategy](delivery-phase-strategy.md). It adds subphases (P0.1…P4.5), the execution protocol and approval gates, and moves suppliers, customers and price lists into P1.2. The phase gates in the table below **remain in force** and apply together with each phase's exit condition. The detailed phase map is Deliverable 12.

Each phase delivers a coherent, testable business capability and must pass the §11.10 design conformance gate. Modules are not built in parallel across phases.

| Phase | Content | Exit gate |
|---|---|---|
| P0 Foundation | Tenancy, company/branch/BU/warehouse/bin, identity, MFA + recovery, predefined roles & scopes, audit with redaction, localization framework (EN/ID, timezones), design system & app shell | Isolation & scope test suite green; secret-scan green; MFA Path T and Path P (dual control) reset flows tested; design conformance on shell + components in EN and ID |
| P1 Master data & inventory core | Items, UoM, Tax Business Locations, tax rules (methods, versions, determination), opening stock, ledger, MWA valuation, adjustments, issues, transfers, bin moves, opname | Quantity + valuation reconciliation green; §9A worked example, reversal and back-dating guard (VAL-05b) tests; concurrency tests |
| P2 Procure-to-pay | Suppliers, PR, PO, approval matrix, receipts, supplier invoices (PPV), payments, purchase returns, debit notes, supplier refunds | E2E P2P incl. partial receipt, return, reversal, debit note, refund; AP reconciliation |
| P3 Order-to-cash | Customers, price lists, SO, reservation/backorder, pick/pack/ship, invoices, payments, sales returns, credit notes, customer refunds | E2E O2C incl. cancellation, partial shipment, return, credit note, refund; AR reconciliation; tax snapshot immutability tests |
| P4 Reporting & hardening | Report catalog, dashboards, exports, load tests vs §12.3, ASVS L2 checklist, accessibility audit, backup/restore drill | Published load-test, security and accessibility reports; successful restore drill |

---

## 18. Decisions

### 18.1 Approved decisions (2026-12-16)
| ID | Decision | Applied in |
|---|---|---|
| D-01 | Reference / portfolio implementation; §12.3 figures are design and load-test targets; no SLA/RPO/RTO; backup/restore documented and tested. | §2.1, §12.2, §12.3 |
| D-02 | Moving weighted average per item × company. | §9A, INV-07 |
| D-03 | One base currency per company (default IDR); no multi-currency; line-level tax, inclusive and exclusive; effective-dated configurable tax codes; snapshots. | §4.3, §9B, FIN-14 |
| D-04 | Indonesia primary; EN (default) + ID UI; company locale and timezone (Asia/Jakarta default; Makassar, Jayapura); UTC storage; Indonesian identity fields. | §12.6 |
| D-05 | Optional single-level bins; lot/batch/serial/expiry deferred with extension points. | §4.3, §5.2, WHS-06 |
| D-06 | Up to 3 sequential approval levels per document type and amount tier; no parallel approvals. | BR-APR-01 |
| D-07 | Predefined system roles; scopes tenant/company/branch/warehouse; custom roles LATER. | §3, IAM-04, IAM-11 |
| D-08 | Simplified credit and debit notes with source references; refunds as separate transactions; no bank/gateway integration; no GL. | FIN-06..09, BR-FIN-06..08 |
| D-09 | Inventory items invoiced from shipped quantities only. | §5.3, BR-SAL-07 |
| D-10 | Platform-provisioned onboarding. | ORG-01 |
| D-11 | Tenant-approved, read-only-by-default, ≤ 24h, fully audited support access. | BR-TEN-07, W24 |
| D-12 | Reserve on confirmation; shortfall becomes unreserved backorder; expiry disabled by default. | SAL-04, SAL-07 |
| D-13 | Per-company period lock. | FIN-12, BR-FIN-05 |
| D-14 | Suspended tenant: read-only + export for Owner/Admin; no new operations. | ORG-04, BR-TEN-05 |
| D-15 | Black sidebar, white text; selected item white surface with black text. | §11.4 |

### 18.2 Recommendations: approved by PO on 2026-12-16 (final)
| ID | Approved recommendation | PO clarification incorporated in v0.3 | Applied in |
|---|---|---|---|
| **R-01** ✔ | Business Unit = optional, flat, company-level **reporting tag**; not an authorization scope. Branch = location hierarchy and access scope. | — | §4.2, BR-TEN-09 |
| **R-02** ✔ | Every warehouse belongs to exactly one branch; each company has a default "Head Office" branch. | — | §4.3, ORG-07, BR-TEN-08 |
| **R-03** ✔ | Valuation in posting order; no automatic historical re-costing. | Document date vs posting timestamp; sequence guard rejecting unsafe back-dated stock postings with explicit explanation; future-date block; immutable cost snapshots; cost-calculation trace. | VAL-05, VAL-05a…e, VAL-13…15 |
| **R-04** ✔ | Supplier-invoice price differences recorded as PPV; no automatic revaluation. | — | PUR-07, §9A |
| **R-05** ✔ | Purchase returns relieve stock at current moving-average cost; difference to original purchase price recorded as purchase return variance. | — | §9A |
| **R-06** ✔ | Receipt (incoming) reversal restricted when later stock activity makes a safe reversal impossible. | — | VAL-10 |
| **R-07** ✔ | Platform-controlled administrative MFA recovery, mandatory for multi-tenant identities. | Single-use recovery codes; identity verification; dual control by two platform operators for privileged/multi-tenant resets; revoke all sessions; invalidate prior codes; verified-channel notification; full audit; tenant admins never reset multi-tenant identities; self-service recovery retained. | §7.11A (MFA-01…10) |
| **R-08** ✔ | Four-level data classification. | — | NFR-SEC-11 |
| **R-09** ✔ | Per-user UI language; formatting per active company locale. | — | L10N-03 |
| **R-10** ✔ | Tax rules selected by invoice date; IDR displayed without decimals. | Generalized into a configurable tax engine (methods, classifications, factors, versions); no universal 12% × 11/12; NPWP/NITKU/legacy separation; non-certification disclaimer. | §9B, §4.2a, L10N-06…09, VAL-06 |

### 18.3 Still unresolved (not blocking PRD approval; settled in later deliverables)
| Item | Where it will be settled |
|---|---|
| Session idle/absolute timeout values | 11 Security & NFR |
| Interactive latency targets for load tests | 11 Security & NFR |
| Typeface (Inter vs IBM Plex Sans) | 07 UI/UX |
| Exact approval tiers seeded for the demo tenant | 05 Role & Permission Matrix |
| Document-number formats per document type | 03 FRS |
| Audit retention beyond 7 years for tax-relevant records (real deployment only) | Out of portfolio scope; noted |
| Seeded demo tax categories and rules (which illustrative classifications to include) | 03 FRS |
| Identity-verification methods for MFA reset (runbook content) | 11 Security & NFR |

## 19. Approval

| Role | Name | Decision | Date |
|---|---|---|---|
| Product Owner | | PRD direction approved; R-01…R-10 approved with clarifications (incorporated in v0.3) | 2026-12-16 |
| Product Owner | | **Formal approval: D-01…D-15, R-01…R-10, all §14 assumptions, v0.3 clarifications. PRD v1.0 declared the approved product requirements baseline.** | 2026-12-16 |
| Product Owner | | Deliverables 03–07 and traceability matrix approved; A-22…A-24 and AUDX approved; self-role assignment rejected; Deliverable 08 authorized (recorded in v1.1) | 2026-12-16 |

**Status:** PRD v1.2 is the **approved product requirements baseline**. Deliverables 03–07 and the traceability matrix are approved (2026-12-16). **System Architecture (08) is authorized**; database design (09), API specification (10), detailed security/NFR specification (11), roadmap (12) and all implementation remain **not authorized**. Any change to this baseline requires a documented change request, a stated reason and a new version.
