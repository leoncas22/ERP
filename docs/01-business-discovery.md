# STOCKWISE — Business Discovery Document

| Field | Value |
|---|---|
| Document | 01 — Business Discovery Document |
| Version | **1.2 — APPROVED PLANNING BASELINE** |
| Status | **APPROVED** planning baseline. Product Owner formal approval 2026-12-16. |
| Date | 2026-12-16 |
| Source | STOCKWISE planning brief (Sections 1–12); Product Owner decisions D-01…D-15; recommendations R-01…R-10 (approved with clarifications) |
| Next deliverable | [02 — Product Requirement Document v1.0 (approved baseline)](02-prd.md) |

### Change history
| Version | Date | Summary |
|---|---|---|
| 1.0 | 2026-12-16 | Baseline rebuilt from the brief (the workspace had no prior document); monochrome direction incorporated; gap and conflict register. |
| 1.1 | 2026-12-16 | Approved as planning baseline. Applied PO decisions: portfolio intent, Indonesia/IDR/EN+ID, MWA costing, single-level bins, predefined roles, credit/debit notes and refunds. Branch and Business Unit separated (§2). Gap/conflict register updated with resolution status (§8). |
| 1.2 | 2026-12-16 | R-01…R-10 approved. Applied clarifications: back-dated stock postings rejected when they would break the valuation sequence (no re-costing); platform-controlled, dual-control MFA reset for privileged and multi-tenant identities; configurable Indonesian tax engine (no universal 12% × 11/12), NPWP/NITKU/legacy NPWP separated, branch code separated from tax location; non-certification disclaimer. Organizational model gains *Tax Business Location* (§2). |
| 1.2 (approved) | 2026-12-16 | **Formally approved by the Product Owner** as the planning baseline, together with PRD v1.0. Content unchanged apart from this record; the A-18 future-date rule is now mandatory business rule BR-INV-11 in the PRD. |

> Statements tagged **[ASSUMPTION]** were approved by the PO on 2026-12-16 (PRD §14). Items tagged **[R-xx ✔]** are PRD recommendations approved by the PO on 2026-12-16.

---

## 1. Product Identity

| Attribute | Value |
|---|---|
| Product name | STOCKWISE |
| Category | Enterprise Business Management System |
| Intent | **Reference / portfolio implementation** demonstrating enterprise-grade engineering (D-01) |
| Business model | General business (industry-agnostic) |
| Target scale | Large enterprise **as design and load-test targets**, not production guarantees (PRD §12.3) |
| Application model | Multi-tenant, multi-company |
| Platform | Web application (responsive desktop + mobile browser) |
| Primary jurisdiction | **Indonesia**: IDR default currency, Asia/Jakarta default timezone, EN (default) + Bahasa Indonesia UI (D-03, D-04) |
| Tax engine | Configurable tax rules for Indonesian VAT. **Not certified tax-compliance software**; no filings (PRD §9B) |
| Visual identity | Minimalist Monochrome Enterprise UI (mandatory, §7) |

**Vision.** One platform where an organization runs its operations end to end: organization structure, master data, inventory and warehouses, suppliers and customers, purchasing, sales, basic receivables and payables, reporting, permissions and audit trails. Priorities: business-logic correctness, data integrity, security, scalability, usability, maintainability.

## 2. Organizational Model

```
STOCKWISE Platform
└── Tenant                          isolation boundary; owns shared master data
    └── Company                     legal entity; owns transactions, stock value, AR/AP
        ├── Tax Business Location   holds NITKU (22-digit); linked from branches; not an operational ID
        ├── Business Unit           optional, flat; functional/organizational reporting tag   [R-01 ✔]
        └── Branch (≥ 1)            operational / geographic location; access scope
            └── Warehouse           physical storage; belongs to exactly one branch           [R-02 ✔]
                └── Bin (optional)  single level, e.g. Rack A / Bin A-01                      (D-05)
User ──< Membership >── Tenant      membership carries predefined roles scoped to tenant / company / branch / warehouse (D-07)
```

**Branch vs Business Unit.** They are different concepts:
- A **branch** is *where* the company operates. It sits in the location hierarchy, is mandatory on every document and can scope access.
- A **business unit** is *which part of the organization* a transaction belongs to. In the MVP it is an optional reporting tag and does not grant access.

PRD §4.2 has the full model.

**Operational vs tax identifiers.** Company code, branch code and warehouse code are internal operational identifiers. NPWP (16-digit, on the company) and NITKU (22-digit, on a Tax Business Location) are tax identifiers. A branch *links* to a Tax Business Location, but its code is never treated as, or derived from, a NITKU. A legacy 15-digit NPWP is kept as an optional compatibility field (PRD §4.2a, L10N-06…09).

- Tenant data is strictly isolated by the backend, never by identifiers the client sends.
- A user identity may hold memberships in several tenants, only by explicit invitation.
- Data scopes (tenant-shared master data, company-owned transactions, warehouse-level inventory, reporting scope) are defined in PRD §4.4.

## 3. Actors

| Level | Actor | Login user in MVP? |
|---|---|---|
| Platform | Platform Super Administrator | Yes (no standing access to tenant data) |
| Platform | System / Background Worker | Service identity |
| Tenant | Tenant Owner, Tenant Administrator | Yes, MFA mandatory |
| Operational | Company Manager, Purchasing, Warehouse, Sales, Finance, Auditor | Yes, predefined roles |
| External | Supplier, Customer | No. Master-data records only **[ASSUMPTION]** |
| External | Integration services | No production integrations; no bank or payment gateway (D-08) |

## 4. Modules in Scope

1. Organization Management
2. Product & Master Data (inventory, non-inventory, service items)
3. Inventory Management (quantity ledger + moving-weighted-average valuation)
4. Warehouse Management (optional single-level bins)
5. Supplier Management
6. Purchasing Management
7. Sales Management
8. Customer Management
9. Basic Finance Operations (AR/AP sub-ledger, credit/debit notes, refunds; no GL)
10. Reports & Analytics
11. User & Access Management (predefined roles, MFA with recovery)
12. Audit Logs (with redaction)

**Outside the MVP:** manufacturing, payroll/HR, GL, intercompany, advanced CRM, workflow designer, e-Faktur/Coretax and tax filing, multi-currency, lot/serial/expiry, custom roles, native mobile apps, portals, production integrations, SLAs.

## 5. Mandatory Business Principles

Brief Section 6 carries over. The approved decisions refine it in these ways (full rule set in PRD §9):
- **Inventory valuation:** moving weighted average per item × company, applied in posting order. Back-dated stock postings that would break the valuation sequence are **rejected with an explanation**; there is no historical re-costing. Reversals use the original cost; outgoing movements use the current average; every cost calculation is traceable and immutable (PRD §9A).
- **Tax:** a configurable rule engine with calculation methods (standard, fixed-rate *besaran tertentu*, zero-rated, exempt/not collected, out of scope), statutory rates, taxable-base factors, transaction classifications and effective dates. No single formula is applied universally. Posted documents keep immutable tax and tax-identity snapshots (PRD §9B).
- **Finance:** credit notes, debit notes and refunds are separate records, each referencing its source document.
- **Approvals:** up to 3 sequential levels per document type and amount tier; no parallel approvals.
- **Audit:** secrets are never stored; restricted personal and financial identifiers are masked.
- **MFA:** self-service recovery codes are always available. Administrative resets of privileged or multi-tenant identities are platform-controlled with dual control; tenant administrators never reset an identity that can access other tenants (PRD §7.11A).

## 6. Core Workflows

Tenant onboarding · Company/branch/BU/warehouse/bin setup · User invitation & roles · Product registration · Purchase request · Purchase order · Partial goods receipt · Stock issue · Warehouse transfer · Stock reservation & backorder · Sales order · Pick, pack & ship · Sales invoice · Customer payment · Supplier invoice · Supplier payment · Stock opname · Stock adjustment · Sales return · Purchase return · **Credit/debit note** · **Refund** · **MFA reset** · **Support access**.

## 7. Visual Design Direction (mandatory, all phases)

| Principle | Requirement |
|---|---|
| Palette | **#FFFFFF** and **#000000** only. Gray only as black/white opacity for secondary text, borders and disabled states. Never an accent. |
| Hierarchy | Contrast, type, spacing, borders, dividers, surface level, icons, layout. Never hue. |
| Default theme | Light. Sidebar black with white text; selected item white with black text (D-15). |
| Dark theme | Optional strict inversion; no accents. |
| Status | Text label + shape/fill/border/icon; labels localized EN/ID; no color semantics. |
| Charts | Black/white marks, patterns and line styles; no rainbow or pie palettes. |
| Prohibited | Colored accents, gradients, neon/glow, colored shadows, dominant glassmorphism, decorative illustration, colored badges, generic AI-dashboard look. |
| Consistency | One design system across all modules and phases; conformance verified in both languages. |

PRD §11 holds the enforceable tokens, components and conformance checklist.

---

## 8. Gap, Conflict & Decision Register (status as of PRD v0.2)

### 8.1 Gaps
| ID | Gap | Status |
|---|---|---|
| G-01 | Capacity targets | **Resolved (D-01)**: design and load-test targets; no SLA/RPO/RTO; backup/restore tested |
| G-02 | Costing method | **Resolved (D-02, R-03…R-06 ✔)**: MWA; event rules, sequence guard and cost trace in PRD §9A |
| G-03 | Currency and tax | **Resolved (D-03, R-10 ✔)**: IDR single currency; configurable tax engine; snapshots |
| G-04 | Jurisdiction and locale | **Resolved (D-04)**: Indonesia; EN/ID; WIB/WITA/WIT; identity fields |
| G-05 | Units of measure | Resolved in PRD (MDM-02) |
| G-06 | Lot/serial/expiry | **Resolved (D-05)**: deferred with extension points |
| G-07 | Bins | **Resolved (D-05)**: optional single level |
| G-08 | Pricing model | Resolved in PRD (MDM-04, SAL-01) |
| G-09 | Supplier invoice workflow | Resolved in PRD (W08) |
| G-10 | Credit/debit notes, refunds | **Resolved (D-08)** |
| G-11 | Payment allocation | Resolved in PRD (FIN-02/03) |
| G-12 | Period locking | **Resolved (D-13)** |
| G-13 | Document numbering | Open: detail in FRS (03) |
| G-14 | Notifications | Resolved in PRD (§10) |
| G-15 | Bulk import | Resolved in PRD (MDM-08) |
| G-16 | Attachments | Resolved in PRD (scope §5.1) |
| G-17 | Credit limit | Resolved in PRD (CUS-02) |
| G-18 | Reorder point | Resolved in PRD (INV-09) |
| G-19 | Tenant lifecycle | **Resolved (D-10, D-14)**; billing out of scope |
| G-20 | Segregation of duties | Assumption A-06 (open) |
| G-21 | Authentication / MFA | **Resolved (R-07 ✔)**: PRD IAM-06, §7.11A |
| G-22 | Report catalog | Resolved in PRD (§7.10) |
| G-23 | **Branch vs Business Unit** | **Resolved (R-01, R-02 ✔)**: PRD §4.2 |
| G-24 | **Audit data protection** | **Resolved (R-08 ✔)**: PRD AUD-06..10, NFR-SEC-11 |
| G-25 | **Data-scope model** | Resolved in PRD §4.4 |
| G-26 | *(v1.2)* **Back-dated stock postings under MWA** | **Resolved (R-03 ✔)**: sequence guard + explicit rejection, PRD VAL-05a…e |
| G-27 | *(v1.2)* **Tax identity model** (NPWP vs NITKU vs legacy vs branch code) | **Resolved**: PRD §4.2a, L10N-06…09 |

### 8.2 Conflicts
| ID | Conflict | Status |
|---|---|---|
| C-01 | Configurable approvals vs no workflow designer | **Resolved (D-06)**: tiered matrix, ≤ 3 sequential levels |
| C-02 | Supplier/Customer as actors vs no portal | Records only (A-01, open) |
| C-03 | Isolation vs platform support | **Resolved (D-11)** |
| C-04 | Basic finance vs returns/valuation | **Resolved (D-02, D-08)**: AR/AP sub-ledger + valuation layer, no GL |
| C-05 | "Negative stock off by default" | Resolved: not allowed in MVP |
| C-06 | Multi-company transfers vs no intercompany | Resolved: same-company only |
| C-07 | No mobile apps vs warehouse floor work | Resolved: responsive task screens |
| C-08 | No tax filing vs tax on invoices | **Resolved (D-03)**: calculation in, filing out |
| C-09 | Monochrome vs error/destructive conventions | Resolved: PRD §11.6 |
| C-10 | Opacity gray vs WCAG contrast | Resolved: token minimums, PRD §11.2 |
| C-11 | Enterprise scale vs unstated intent | **Resolved (D-01)** |
| C-12 | Global MFA identity vs tenant-level administration (one tenant's admin could reset a user who also belongs to another tenant) | **Resolved (R-07 ✔)**: platform-controlled dual-control path, PRD §7.11A |
| C-13 | Bahasa Indonesia labels vs dense monochrome layouts | Resolved: bilingual conformance check, PRD §11.10 item 9 |
| C-14 | *(v1.2)* "Large enterprise" tax handling vs portfolio scope | Resolved: configurable engine plus a mandatory non-certification disclaimer, PRD §9B |
