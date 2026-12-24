# STOCKWISE — 03 Functional Requirements Specification (FRS)

| Field | Value |
|---|---|
| Document | 03 — Functional Requirements Specification |
| Version | **1.2 — APPROVED** (Approved by PO 2026-12-16; v1.1 records the PO decisions on A-22…A-24, OI-05-1, OI-05-2 and stock-count variance posting; **v1.2, PO change of 2026-12-24:** the code `INVITATION_INVALID` is now `LINK_INVALID`, for invitation and password-reset links) |
| Date | 2026-12-16 |
| Baseline | [PRD v1.2](02-prd.md) (approved) |
| Related | [04 User Stories](04-user-stories-acceptance-criteria.md) · [05 Permissions](05-role-permission-matrix.md) · [06 Workflows](06-business-process-workflows.md) · [07 UI/UX](07-ui-ux-design-requirements.md) · [Traceability](traceability-matrix.md) |

## 0. How to read this document

- One functional requirement (FR) per PRD requirement, with the same suffix: `FR-INV-03` refines PRD `INV-03`. Every MVP requirement (MUST/SHOULD) is specified here; LATER requirements are listed in §17 and not specified.
- Each FR has thirteen fields. The **Trace** line links the FR to its PRD ID, workflow (06) and UI/UX requirements (07). **Authorization** lists permission codes from 05. **Rules** lists PRD business rules.
- Behavior shared by many FRs is defined once in §1 (standard behaviors `SD-xx`, common validations `CV-xx`) and §2 (business exception codes). An FR that says "SD-ALL" applies all of §1.1.
- Nothing here prescribes architecture, database or API design. Exception codes are **business** outcomes; their transport format is defined in deliverable 10.

---

## 1. Shared behavior

### 1.1 Standard behaviors (SD)
| ID | Behavior | PRD source |
|---|---|---|
| SD-01 | **Authorization and scope:** evaluated server-side per 05 §1.4 on every command, query, export and job. Out-of-scope records behave as non-existent; a reference to a record of another tenant is rejected the same way (never resolved, never linked). | NFR-SEC-02/03, BR-TEN-02/03/06 |
| SD-02 | **Tenant state:** in a SUSPENDED tenant every write is rejected with `TENANT_SUSPENDED`; in a support session without write approval, writes are rejected with `SUPPORT_SESSION_READ_ONLY`. | BR-TEN-05/07 |
| SD-03 | **Lifecycle:** documents follow PRD §6 plus their module-specific states; any other transition is rejected with `INVALID_STATUS_TRANSITION`. Editing only in DRAFT. | BR-REL-03 |
| SD-04 | **Numbering:** sequence per company × document type × calendar year, format `{PREFIX}-{YYYY}-{NNNNNN}` with optional branch segment `{PREFIX}-{BRANCH}-{YYYY}-{NNNNNN}` (company setting). Operational documents (PR, PO, SO, transfer, issue, adjustment, opname, receipt, shipment, returns) receive their number on creation. **Financial documents** (invoices, notes, payments, refunds, write-offs) receive their number **on posting**, so posted financial numbers have no gaps; drafts show a temporary reference. Default prefixes: PR, PO, GR, SI-AP (supplier invoice), PAY-AP, SO, PK (pick), SHP, INV (sales invoice), PAY-AR, CN, DN, RF, TR, IS, ADJ, OPN, BM, RTS (sales return), RTP (purchase return), OS (opening stock), WO. | A-08, ORG-03 |
| SD-05 | **Audit:** every state change, posting, reversal, approval decision and master/setting change produces an audit record per AUD-01/02, redacted per AUD-06…08. | AUD-01 |
| SD-06 | **Idempotency:** critical commands (submit, approve, reject, post, reverse, receive, dispatch, ship, pay, allocate, refund, void, MFA reset steps) accept an idempotency key; a replay returns the original outcome without side effects. | BR-REL-02 |
| SD-07 | **Concurrency:** documents carry a version; a write based on a stale version is rejected with `STALE_VERSION`. Stock balances serialize per item × warehouse(× bin); valuation state serializes per item × company; reservation and posting cannot interleave to double-allocate. Contention that cannot be resolved returns `CONCURRENT_UPDATE` (retryable, nothing applied). | BR-INV-07, NFR-REL-01 |
| SD-08 | **Posting:** atomic (all ledger lines, valuation updates, balances, open items and status, or nothing); checks run in the order period lock → future date (stock) → sequence guard (stock) → quantity/value sufficiency → business rules → valuation. | BR-REL-01, VAL-05e |
| SD-09 | **Period lock:** posting date (document date) on or before the company lock date → `PERIOD_LOCKED`. | BR-FIN-05 |
| SD-10 | **Approval:** submission evaluates the approval matrix (05 §5); decisions recorded with level, actor, timestamp, comment and policy version; SoD enforced (`SOD_VIOLATION`); approver rights re-checked at decision (`APPROVAL_NOT_AUTHORIZED`); material change voids decisions. | BR-APR-01…05 |
| SD-11 | **Reasons:** reject, cancel, reverse, void, write-off, short-close, override and MFA reset require a reason (free text ≥ 5 characters, plus reason code where a reason-code list exists). | AUD-01 |
| SD-12 | **Attachments:** any transactional document accepts file attachments; adding/removing is audited; attachments on posted documents can be added but not removed. | §5.1 PRD |
| SD-13 | **Localization:** all messages, labels and statuses rendered in the user's language; amounts, dates and numbers formatted by the active company locale; date boundaries in company timezone. | L10N-01…05 |
| SD-14 | **Context:** every document records tenant, company and branch from the server-resolved context; BU optional unless the company makes it mandatory. | BR-TEN-01, §4.2 |

### 1.2 Common validations (CV)
| ID | Validation |
|---|---|
| CV-01 | All referenced company, branch, warehouse, bin and BU belong to the document's company → else `CROSS_COMPANY_REFERENCE`. |
| CV-02 | Referenced items, suppliers, customers, tax codes are ACTIVE and enabled for the company → else `INACTIVE_MASTER_RECORD` (or `SUPPLIER_ON_HOLD`). |
| CV-03 | Quantities > 0, in a UoM defined for the item, within the UoM's precision; converted to base UoM for the ledger. |
| CV-04 | Monetary amounts ≥ 0 (unless the field explicitly allows negatives), in company base currency, rounded to the currency minor unit. |
| CV-05 | Document date is a valid calendar date in company timezone; stock-affecting documents not later than today (`FUTURE_DATED_STOCK_DOCUMENT`, BR-INV-11). |
| CV-06 | Mandatory fields present; text within length limits; codes unique within their scope. |

---

## 2. Business exception catalog
| Code | Meaning | Typical FRs |
|---|---|---|
| `NOT_FOUND` | Record does not exist **or** is outside caller scope (indistinguishable) | all |
| `FORBIDDEN` | Caller can see the record but lacks the permission for this action | all |
| `TENANT_SUSPENDED` | Write attempted in suspended tenant | all writes |
| `SUPPORT_SESSION_READ_ONLY` | Write attempted in read-only support session | all writes |
| `VALIDATION_FAILED` | Field-level validation errors (list of field + message) | all |
| `CROSS_COMPANY_REFERENCE` | CV-01 violation | documents |
| `INACTIVE_MASTER_RECORD` / `SUPPLIER_ON_HOLD` | CV-02 violation | documents |
| `INVALID_STATUS_TRANSITION` | Transition not allowed from current status | documents |
| `STALE_VERSION` / `CONCURRENT_UPDATE` | Concurrency conflict (SD-07) | writes |
| `PERIOD_LOCKED` | Posting date ≤ lock date | postings |
| `FUTURE_DATED_STOCK_DOCUMENT` | Stock document dated after today | stock postings |
| `VALUATION_SEQUENCE_VIOLATION` | Back-dated stock posting would precede a later-dated movement of the same item anywhere in the company (VAL-05b/c) | stock postings |
| `INSUFFICIENT_STOCK` | Posting would make on-hand/in-transit negative | stock postings |
| `INSUFFICIENT_AVAILABLE_STOCK` | Reservation/issue exceeds available | reservations |
| `NEGATIVE_VALUE_PREVENTED` | Posting would make inventory value negative | stock postings |
| `OVER_RECEIPT` | Receipt above ordered × (1 + tolerance) | receipts |
| `REVERSAL_NOT_SAFE` | Incoming reversal after later outgoing movement (VAL-10) | reversals |
| `OPNAME_FREEZE_ACTIVE` | Movement on frozen item/bin | stock postings |
| `COST_REQUIRED` | Positive movement with no AVG history and no entered cost | adjustments |
| `OPENING_STOCK_EXISTS` | Opening stock already posted for item × warehouse | opening stock |
| `SOD_VIOLATION` | Segregation-of-duties breach | approvals, bank confirm, MFA |
| `APPROVAL_NOT_AUTHORIZED` | Approver lacks role/level/scope at decision time | approvals |
| `APPROVAL_INVALIDATED` | Material change after approval | documents |
| `CREDIT_LIMIT_EXCEEDED` | Credit check in BLOCK mode (in WARN mode → approval routing) | SO |
| `INVOICE_QTY_EXCEEDS_SHIPPED` | Invoice qty > shipped − invoiced | sales invoices |
| `INVOICE_MISMATCH` | Supplier invoice qty/price differs from PO/receipt | supplier invoices |
| `ALLOCATION_EXCEEDS_BALANCE` | Allocation > open balance or > unallocated amount | payments, notes |
| `PROBABLE_DUPLICATE` | Warning requiring explicit confirmation (FIN-04) | payments, refunds |
| `NOTE_EXCEEDS_SOURCE` | Cumulative notes > source amount | notes |
| `REFUND_EXCEEDS_CREDIT` | Refund > available credit | refunds |
| `VOID_NOT_ALLOWED` | Void of a document with applications | invoices |
| `TAX_VERSION_IMMUTABLE` / `TAX_VERSION_OVERLAP` / `TAX_RULE_NOT_FOUND` / `VAT_NOT_ALLOWED_NON_PKP` | Tax configuration and determination | tax |
| `IDENTIFIER_FORMAT_INVALID` / `NPWP_NITKU_MISMATCH` | Indonesian identifier validation | master data |
| `BASE_CURRENCY_LOCKED` / `ITEM_ATTRIBUTE_LOCKED` / `DEACTIVATION_BLOCKED` | Protected attributes / deactivation | master data, org |
| `LAST_OWNER` | Removing/disabling the last Tenant Owner | IAM |
| `SELF_ROLE_ASSIGNMENT_PROHIBITED` | Actor attempts to change their own role assignment or scope (AZ-10) | IAM |
| `LINK_INVALID` | Emailed link (invitation or password reset) unknown, expired, revoked, replaced or used. One answer for all of them, so that nothing about the link or the account can be learned from it | IAM |
| `MFA_REQUIRED` / `MFA_FACTOR_LOCKED` | MFA not satisfied / locked | IAM, MFA |
| `MFA_RESET_PATH_P_REQUIRED` / `MFA_SELF_RESET_FORBIDDEN` | MFA reset authority violations | MFA |
| `RATE_LIMITED` | Throttled | auth, MFA, exports |
| `RESERVATION_RELEASED` | Shipment against a released/expired reservation | shipments |
| `IMPORT_VALIDATION_FAILED` | Import file has row errors (commit refused) | imports |

---

## 3. Organization Management (ORG)

#### FR-ORG-01 · Provision tenant · MUST
- **Trace:** PRD ORG-01 | WF W01 | UX UX-SEC-01, UX-FRM-01
- **Description:** Platform admin creates a tenant and issues the initial Tenant Owner invitation; no self-service sign-up (D-10).
- **Preconditions:** Caller authenticated with MFA as PSA.
- **Inputs:** Tenant name, tenant code (unique platform-wide), Owner email, Owner display name, default language (EN default).
- **Processing:** Create tenant in status PROVISIONED; create invitation (Owner role, Tenant scope) per FR-IAM-01; on acceptance tenant becomes ACTIVE.
- **Outputs:** Tenant record, invitation sent (NOTIF-01), audit record (platform audit).
- **Validation:** Code unique, 3–20 chars `[A-Z0-9-]`; email syntactically valid.
- **Exceptions:** `VALIDATION_FAILED` (duplicate code); invitation delivery failure → invitation remains re-sendable.
- **Authorization:** `platform.tenant.provision` (the tenant is located through the registry, `platform.tenant.view`; registry metadata only, no business data)
- **Rules:** BR-TEN-01, BR-TEN-07 (no tenant data access implied)
- **Dependencies:** FR-IAM-01, FR-NOTIF-01
- **Verification:** Tenant created PROVISIONED; Owner acceptance → ACTIVE; PSA cannot read any business record of the tenant afterwards.

#### FR-ORG-02 · Manage organization units · MUST
- **Trace:** PRD ORG-02 | WF W02 | UX UX-FRM-01, UX-TBL-01, UX-MOD-02
- **Description:** Maintain companies, branches, business units, warehouses, bins and Tax Business Locations.
- **Preconditions:** Tenant ACTIVE.
- **Inputs:** Per unit: code, name, status, parent (company for branch/BU/tax location; branch for warehouse; warehouse for bin), address; bin: code, optional grouping label (e.g., "Rack A"), sellable flag; warehouse: sellable flag (non-sellable warehouses hold returned/quarantined goods).
- **Processing:** Create/edit; deactivate only when no open documents reference the unit and stock is zero (warehouse/bin) or no active children (company/branch).
- **Outputs:** Unit record; audit.
- **Validation:** Codes unique within parent; a warehouse has exactly one branch (BR-TEN-08); bins single level.
- **Exceptions:** `DEACTIVATION_BLOCKED` (lists blocking documents/stock); `VALIDATION_FAILED`.
- **Authorization:** `tenant.org.manage`; bins also `warehouse.bin.manage`
- **Rules:** BR-TEN-04, BR-TEN-08, BR-TEN-09, BR-INV-10
- **Dependencies:** FR-ORG-07
- **Verification:** Cannot deactivate warehouse with stock; cannot attach warehouse to two branches; BU never appears as an assignable scope.

#### FR-ORG-03 · Company settings · MUST
- **Trace:** PRD ORG-03 | WF W02 | UX UX-FRM-01, UX-FRM-09, UX-L10N-03
- **Description:** Maintain company legal and operational settings.
- **Preconditions:** Company exists.
- **Inputs:** Legal name, NPWP (16), legacy NPWP (15, optional), PKP status + date, NIB, address, base currency (default IDR), locale (default id-ID), timezone (Asia/Jakarta default; Asia/Makassar; Asia/Jayapura), fiscal year start month, numbering settings (prefixes, branch segment on/off), period lock date (via FR-FIN-12), BU-mandatory flag.
- **Processing:** Save; base currency becomes immutable after the first posting in the company.
- **Outputs:** Settings; audit (identifiers RESTRICTED only when individual — company NPWP is INTERNAL).
- **Validation:** Identifier formats per FR-L10N-06/07; timezone from the supported list; currency ISO code.
- **Exceptions:** `BASE_CURRENCY_LOCKED`; `IDENTIFIER_FORMAT_INVALID`.
- **Authorization:** `tenant.org.manage`, `tenant.numbering.manage` (numbering)
- **Rules:** D-03, D-04, BR-TAX-09
- **Dependencies:** FR-L10N-02, FR-L10N-06
- **Verification:** Currency change rejected after first posting; timezone change affects display only, not stored UTC values.

#### FR-ORG-04 · Suspend / reactivate tenant · MUST
- **Trace:** PRD ORG-04 | WF W25 | UX UX-SEC-04, UX-MOD-03
- **Description:** Platform admin suspends or reactivates a tenant (D-14).
- **Preconditions:** Tenant ACTIVE (suspend) or SUSPENDED (reactivate).
- **Inputs:** Tenant, reason, typed confirmation of tenant code.
- **Processing:** Set status; from that moment all writes in the tenant fail (SD-02); in-flight approvals cannot be decided; scheduled business jobs stop except those allowed in 05 SY-05; TO/TA keep read and full export.
- **Outputs:** Status change; NOTIF to Tenant Owners; platform audit.
- **Validation:** Reason mandatory; typed confirmation matches.
- **Exceptions:** `INVALID_STATUS_TRANSITION`.
- **Authorization:** `platform.tenant.suspend` (the tenant is located through the registry, `platform.tenant.view`; registry metadata only, no business data)
- **Rules:** BR-TEN-05
- **Dependencies:** FR-ORG-06
- **Verification:** After suspension, post/approve/create return `TENANT_SUSPENDED`; Owner export succeeds; reactivation restores writes.

#### FR-ORG-05 · Operational settings · MUST
- **Trace:** PRD ORG-05 | WF W02 | UX UX-FRM-01, UX-APR-05
- **Description:** Maintain approval matrix, over-receipt tolerance, reservation expiry, default payment terms, credit-check mode, backorder policy.
- **Preconditions:** Company exists.
- **Inputs:** Matrix (document type → tiers → 1–3 levels → role); tolerance % (default 0); reservation expiry on/off + hours (default off); default payment term; credit mode WARN/BLOCK; discount limits per role.
- **Processing:** Each matrix save creates a new policy version effective immediately for new submissions.
- **Outputs:** Versioned settings; audit.
- **Validation:** Tiers ordered, non-overlapping, contiguous from 0; levels ≤ 3; each level role holds the matching approve permission (05 §4); tolerance 0–100.
- **Exceptions:** `VALIDATION_FAILED`.
- **Authorization:** `tenant.settings.manage`, `tenant.approval_matrix.manage`
- **Rules:** BR-APR-01, D-06, D-12
- **Dependencies:** 05 §5
- **Verification:** A 4th level is rejected; in-flight document keeps its captured policy version.

#### FR-ORG-06 · Tenant data export · MUST
- **Trace:** PRD ORG-06 | WF W25 | UX UX-FDB-07, UX-TBL-10
- **Description:** Full machine-readable export of the tenant's data on Owner/Admin request, available also during suspension.
- **Preconditions:** Requester holds `tenant.data_export`.
- **Inputs:** Optional company filter; format (CSV bundle with manifest).
- **Processing:** Background job (SY-03 re-check); includes master data, documents, ledger, valuation, open items, audit (masked per AUD-10); SECRET data never included.
- **Outputs:** Download link (single-use, time-limited); NOTIF-03; audit.
- **Validation:** One running full export per tenant at a time.
- **Exceptions:** `RATE_LIMITED`.
- **Authorization:** `tenant.data_export`
- **Rules:** AUD-06, AUD-10, D-14
- **Dependencies:** FR-RPT-03
- **Verification:** Export of suspended tenant succeeds; scan finds no SECRET values.

#### FR-ORG-07 · Default Head Office branch · MUST
- **Trace:** PRD ORG-07 | WF W02 | UX UX-FRM-01
- **Description:** Creating a company auto-creates branch "Head Office" (code `HO`), and, when an NPWP is entered, a head-office Tax Business Location.
- **Preconditions:** Company creation.
- **Inputs:** None beyond company data.
- **Processing:** Create branch in same transaction; it can be renamed but the company must always keep ≥ 1 active branch.
- **Outputs:** Branch record; audit.
- **Validation:** Last active branch cannot be deactivated.
- **Exceptions:** `DEACTIVATION_BLOCKED`.
- **Authorization:** `tenant.org.manage`
- **Rules:** R-02, BR-TEN-08
- **Dependencies:** FR-ORG-02
- **Verification:** New company has exactly one branch; deactivating it fails.

#### FR-TEN-07 · Support access session · MUST
- **Trace:** PRD BR-TEN-07 | WF W24 | UX UX-SEC-05, UX-MOD-03
- **Description:** Platform admin requests time-boxed access to a tenant. A Tenant Owner approves it. The session is read-only by default, with write mode only by a separate explicit approval. It lasts at most 24 h, can be revoked, and is fully audited "on behalf of" the session (D-11). *(BR-TEN-07 has no PRD requirement ID; it is specified here so that it is not omitted.)*
- **Preconditions:** Tenant ACTIVE or SUSPENDED.
- **Inputs:** Tenant, purpose, requested duration (≤ 24 h), requested mode (read / write); Owner decision.
- **Processing:** REQUESTED → APPROVED → ACTIVE (on first use) → EXPIRED (job `support_session.expire`) / REVOKED. Write mode needs a separate Owner approval and never permits approving, MFA reset or role changes. A persistent banner is shown to the platform admin during the session.
- **Outputs:** Session; NOTIF-07; every action audited with platform admin + session ID.
- **Validation:** Duration ≤ 24 h; approver holds `tenant.support_access.approve`.
- **Exceptions:** `SUPPORT_SESSION_READ_ONLY`, `INVALID_STATUS_TRANSITION`, `FORBIDDEN`.
- **Authorization:** `platform.support_access.request`, `tenant.support_access.approve`
- **Rules:** BR-TEN-07, AZ-09, D-11
- **Dependencies:** FR-NOTIF-07, FR-AUD-02
- **Verification:** Write attempt in read-only session rejected; session unusable after 24 h; Owner revocation ends it immediately.

---

## 4. Product & Master Data (MDM)

#### FR-MDM-01 · Item master · MUST
- **Trace:** PRD MDM-01 | WF W04 | UX UX-FRM-01, UX-TBL-01
- **Description:** Create and maintain items of type inventory, non-inventory, service.
- **Preconditions:** Tenant ACTIVE.
- **Inputs:** Code (unique per tenant), name (EN/ID optional second name), type, category, base UoM, tax category, `tracking_mode` (fixed `NONE`), sellable/purchasable flags, status DRAFT/ACTIVE/INACTIVE.
- **Processing:** Save; ACTIVE items become selectable on documents of companies where enabled.
- **Outputs:** Item; audit.
- **Validation:** Code `[A-Z0-9._-]{1,40}` unique; base UoM required; tracking mode must be NONE in MVP.
- **Exceptions:** `VALIDATION_FAILED`; `ITEM_ATTRIBUTE_LOCKED` (see FR-MDM-10).
- **Authorization:** `item.manage` (write), `item.view` (read)
- **Rules:** §5.3 item types, D-05 extension point
- **Dependencies:** FR-MDM-02, FR-MDM-05
- **Verification:** Service item cannot appear on stock documents; tracking mode other than NONE rejected.

#### FR-MDM-02 · UoM and conversions · MUST
- **Trace:** PRD MDM-02 | WF W04 | UX UX-FRM-03
- **Description:** Define UoMs per item with fixed conversion factors to base UoM and quantity precision.
- **Preconditions:** Item exists.
- **Inputs:** UoM code, factor to base (> 0, decimal), precision (0–4 decimals).
- **Processing:** Document lines in any defined UoM are converted to base UoM (factor × qty) for ledger/balances; original UoM and qty kept on the line.
- **Outputs:** Conversion table; audit.
- **Validation:** Base UoM factor = 1; converted base qty must respect base precision, else `VALIDATION_FAILED`.
- **Exceptions:** Conversion used by posted documents cannot be changed (`ITEM_ATTRIBUTE_LOCKED`); add a new UoM instead.
- **Authorization:** `item.manage`
- **Rules:** BR-INV-01
- **Dependencies:** FR-MDM-01
- **Verification:** 2 BOX (×12) received → +24 PCS in ledger.

#### FR-MDM-03 · Company enablement of shared masters · MUST
- **Trace:** PRD MDM-03 | WF W04 | UX UX-FRM-01
- **Description:** Items, suppliers, customers, tax codes are tenant-shared and enabled per company.
- **Preconditions:** Master record exists.
- **Inputs:** List of companies to enable/disable; company-specific settings (default tax code, flags).
- **Processing:** Enabled records become selectable in that company; disabling blocks new documents, history unaffected.
- **Outputs:** Enablement records; audit.
- **Validation:** Cannot disable while open (non-terminal) documents in that company reference it.
- **Exceptions:** `DEACTIVATION_BLOCKED`.
- **Authorization:** `item.manage` / `supplier.manage` / `customer.manage` / `tax.manage`
- **Rules:** BR-TEN-04, PRD §4.4
- **Dependencies:** FR-MDM-01, FR-SUP-02, FR-CUS-01
- **Verification:** Document in company B referencing an item enabled only in A → `INACTIVE_MASTER_RECORD`.

#### FR-MDM-04 · Price lists · MUST
- **Trace:** PRD MDM-04 | WF W13 | UX UX-TBL-01, UX-FRM-04
- **Description:** Company price lists with validity, inclusive/exclusive flag and customer assignment.
- **Preconditions:** Company exists.
- **Inputs:** Code, name, inclusive/exclusive, valid from/to, lines (item, UoM, unit price, optional min qty breaks); customer assignments.
- **Processing:** Price resolution on SO (FR-SAL-01): customer's list valid on document date → qty break → base UoM conversion; fallback to company default list; none → line blocked.
- **Outputs:** Price list; audit.
- **Validation:** No overlapping validity for the same list code; price ≥ 0; one default list per company.
- **Exceptions:** `VALIDATION_FAILED`.
- **Authorization:** `price_list.manage`, `price_list.view`
- **Rules:** BR-SAL-02, BR-SAL-03
- **Dependencies:** FR-MDM-01
- **Verification:** Price change after SO confirmation does not change the SO (snapshot).

#### FR-MDM-05 · Tax rules configuration · MUST
- **Trace:** PRD MDM-05 | WF W04 | UX UX-FRM-05, UX-TBL-01
- **Description:** Configure tax codes, effective-dated versions, item tax categories and the determination table (§9B).
- **Preconditions:** Tenant ACTIVE.
- **Inputs:** Tax code (code, name, type VAT/other); version (method `STANDARD`/`FIXED_RATE`/`ZERO_RATED`/`EXEMPT`/`NOT_COLLECTED`/`OUT_OF_SCOPE`, statutory rate %, taxable base factor numerator/denominator, specified percentage or component list, recoverable flag, effective from/to, legal reference text, e-Faktur transaction code); item tax categories; determination rows (priority, item tax category, transaction type, counterparty class, PKP status → tax code).
- **Processing:** Versions selectable by tax date; a version referenced by any posted document is locked except `effective_to`.
- **Outputs:** Configuration; audit including before/after of rates.
- **Validation:** Factor stored as exact fraction (denominator > 0); rate 0–100; no overlapping versions per code; determination rows unique by key+priority.
- **Exceptions:** `TAX_VERSION_IMMUTABLE`, `TAX_VERSION_OVERLAP`.
- **Authorization:** `tax.manage`, `tax.view`
- **Rules:** BR-TAX-01…05, D-03
- **Dependencies:** FR-FIN-14
- **Verification:** Editing a used version's rate rejected; demo seed contains ≥ 3 different methods (BR-TAX-04).

#### FR-MDM-06 · Payment terms · MUST
- **Trace:** PRD MDM-06 | WF W02 | UX UX-TBL-01
- **Description:** Payment terms master (e.g., NET 30, COD) used to compute due dates.
- **Preconditions:** —
- **Inputs:** Code, name, days, basis (document date).
- **Processing:** Due date = invoice date + days (company timezone).
- **Outputs:** Term; audit.
- **Validation:** Days 0–365; code unique.
- **Exceptions:** `DEACTIVATION_BLOCKED` when referenced by open documents.
- **Authorization:** `reference_data.manage`
- **Rules:** —
- **Dependencies:** FR-FIN-13 (aging)
- **Verification:** NET 30 invoice dated 1 Dec → due 31 Dec.

#### FR-MDM-07 · Reason codes · MUST
- **Trace:** PRD MDM-07 | WF W18 | UX UX-MOD-04
- **Description:** Reason codes per use (adjustment, issue, return, note, cancellation, write-off, reversal).
- **Preconditions:** —
- **Inputs:** Code, labels EN/ID, use type, active flag.
- **Processing:** Required on the corresponding documents (SD-11).
- **Outputs:** Codes; audit.
- **Validation:** Unique per use type.
- **Exceptions:** —
- **Authorization:** `reference_data.manage`
- **Rules:** BR-INV-02
- **Dependencies:** —
- **Verification:** Adjustment without reason code rejected.

#### FR-MDM-08 · CSV import · MUST
- **Trace:** PRD MDM-08 | WF W02 | UX UX-FDB-07, UX-TBL-09
- **Description:** Import items, customers, suppliers, price lists, bins and opening stock via CSV with dry run.
- **Preconditions:** Template downloaded; requester authorized for the target data.
- **Inputs:** File, entity type, mode (dry run / commit), target company (where applicable).
- **Processing:** Background job; dry run validates every row with the same rules as manual entry and returns a row-level report; commit is all-or-nothing; opening-stock import creates an opening stock document (FR-INV-06) in DRAFT for Finance to post.
- **Outputs:** Validation report (row, column, message); created records; audit summary + per-record audit.
- **Validation:** Header matches template; max rows per file (set in 11); encoding UTF-8.
- **Exceptions:** `IMPORT_VALIDATION_FAILED` (commit refused if any row fails).
- **Authorization:** `masterdata.import`; opening stock additionally `inventory.opening_stock.post` to post
- **Rules:** SY-03 (permission re-check)
- **Dependencies:** FR-RPT-03 (job framework)
- **Verification:** File with one bad row → dry run lists it, commit creates nothing.

#### FR-MDM-09 · Barcodes · SHOULD
- **Trace:** PRD MDM-09 | WF W14 | UX UX-RSP-04, UX-FRM-08
- **Description:** One or more barcodes per item and UoM, usable in lookups and handheld screens.
- **Preconditions:** Item exists.
- **Inputs:** Barcode string, UoM.
- **Processing:** Scan (keyboard wedge) resolves item + UoM.
- **Outputs:** Barcode records.
- **Validation:** Unique per tenant.
- **Exceptions:** `VALIDATION_FAILED` (duplicate).
- **Authorization:** `item.manage`
- **Rules:** A-07
- **Dependencies:** FR-WHS-07
- **Verification:** Scanning box barcode adds line in BOX UoM.

#### FR-MDM-10 · Item attribute lock · MUST
- **Trace:** PRD MDM-10 | WF W04 | UX UX-FRM-02
- **Description:** Type, base UoM and tracking mode are locked once the item appears in any posted document.
- **Preconditions:** Item referenced by a posted document.
- **Inputs:** Attempted change.
- **Processing:** Reject change; UI shows locked fields.
- **Outputs:** —
- **Validation:** —
- **Exceptions:** `ITEM_ATTRIBUTE_LOCKED`.
- **Authorization:** `item.manage`
- **Rules:** VAL-03 (history integrity)
- **Dependencies:** FR-MDM-01
- **Verification:** Change base UoM after a receipt → rejected.

---

## 5. Inventory Management (INV)

#### FR-INV-01 · Stock movement ledger · MUST
- **Trace:** PRD INV-01 | WF W-VAL | UX UX-DET-04, UX-DET-05
- **Description:** Every quantity change is an immutable movement with quantity, unit cost, value and a VAL-13 cost calculation record, linked to its source document line.
- **Preconditions:** A stock-affecting document is posted.
- **Inputs:** Source line, item, warehouse, bin (or default location), signed base quantity, effective date (document date), cost source.
- **Processing:** Within the posting transaction (SD-08): assign valuation sequence number per item × company; apply §9A rule; write movement + cost record (Q/V/AVG before and after); update balances.
- **Outputs:** Movement(s); updated balances and valuation state.
- **Validation:** BR-INV-03 (no negative qty/value), VAL-02.
- **Exceptions:** `INSUFFICIENT_STOCK`, `NEGATIVE_VALUE_PREVENTED`, `VALUATION_SEQUENCE_VIOLATION`, `FUTURE_DATED_STOCK_DOCUMENT`.
- **Authorization:** Inherited from the posting document's permission; no direct create/edit/delete exists for movements.
- **Rules:** BR-INV-01, BR-INV-02, BR-INV-05, VAL-01…VAL-15
- **Dependencies:** FR-INV-07
- **Verification:** No operation can update or delete a movement; integrity replay (VAL-15) passes after every test scenario.

#### FR-INV-02 · Stock balances · MUST
- **Trace:** PRD INV-02 | WF W-VAL | UX UX-TBL-06, UX-DET-04
- **Description:** Maintain on-hand, reserved and available per item × warehouse × bin; in-transit per company (and per transfer).
- **Preconditions:** —
- **Inputs:** Movements, reservations.
- **Processing:** Available = on-hand − reserved; bin moves shift bin balances only; in-transit increases on dispatch and decreases on receipt/discrepancy.
- **Outputs:** Balance views (quantities); values only with `view_cost`.
- **Validation:** Reserved ≤ on-hand per warehouse at all times.
- **Exceptions:** —
- **Authorization:** `inventory.view`; values `view_cost`
- **Rules:** BR-INV-04, BR-INV-06, BR-INV-10
- **Dependencies:** FR-INV-01, FR-SAL-04
- **Verification:** Balance equals sum of movements per item × warehouse (NFR-REL-04).

#### FR-INV-03 · Stock issue · MUST
- **Trace:** PRD INV-03 | WF W10 | UX UX-FRM-03, UX-APR-02
- **Description:** Issue stock for internal consumption or write-off with reason code; approval by value tier.
- **Preconditions:** Warehouse active; item inventory type.
- **Inputs:** Warehouse, bin, document date, lines (item, qty, UoM), reason code, BU (optional), note.
- **Processing:** DRAFT → submit (tier by qty × current AVG) → approval (SD-10) → post: − qty at current AVG (§9A).
- **Outputs:** Posted issue, movements, consumption value (visible with `view_cost`).
- **Validation:** CV-01…06; qty ≤ available at posting.
- **Exceptions:** `INSUFFICIENT_AVAILABLE_STOCK`, `OPNAME_FREEZE_ACTIVE`, `VALUATION_SEQUENCE_VIOLATION`, `PERIOD_LOCKED`.
- **Authorization:** `inventory.issue.create`, `inventory.issue.approve`
- **Rules:** BR-INV-03, VAL-04, BR-INV-11, BR-INV-12
- **Dependencies:** FR-ORG-05 (matrix)
- **Verification:** Issue ≤ 1 jt auto-approves (seed); > 1 jt requires CM.

#### FR-INV-04 · Stock adjustment · MUST
- **Trace:** PRD INV-04 | WF W18 | UX UX-FRM-03, UX-APR-02
- **Description:** Positive/negative quantity adjustments with reason and tiered approval.
- **Preconditions:** As FR-INV-03.
- **Inputs:** Warehouse, bin, date, lines (item, signed qty, UoM, entered unit cost only when no AVG history), reason code.
- **Processing:** Tier by |qty| × AVG; positive lines at current AVG (or last known AVG; else entered cost requiring `inventory.cost.enter`); negative at current AVG.
- **Outputs:** Posted adjustment; movements.
- **Validation:** Entered cost > 0 when required.
- **Exceptions:** `COST_REQUIRED`, `INSUFFICIENT_STOCK`, `VALUATION_SEQUENCE_VIOLATION`.
- **Authorization:** `inventory.adjustment.create`, `inventory.adjustment.approve`, `inventory.cost.enter`, `view_cost`
- **Rules:** §9A event table, BR-INV-11, BR-INV-12
- **Dependencies:** FR-MDM-07
- **Verification:** Positive adjustment on item with Q = 0 and last AVG 50,000 posts at 50,000.

#### FR-INV-05 · Stock opname · MUST
- **Trace:** PRD INV-05 | WF W17 | UX UX-RSP-04, UX-TBL-05, UX-APR-02
- **Description:** Physical count: plan → freeze → count (optionally blind) → review → approve → post variance adjustment.
- **Preconditions:** No open opname for the same warehouse/bins.
- **Inputs:** Warehouse, scope (all/bins/items), blind flag, count date (≤ today), counters; count lines (item, bin, counted qty).
- **Processing:** On freeze, snapshot system qty per item × bin and block movements of frozen items/bins (FR-WHS-08); variance = counted − snapshot; submit → approval by variance value tier → post the variance adjustment **dated the posting date (today)**, at the AVG current at posting → unfreeze. Because frozen bins cannot move, the quantity variance measured at freeze time is still valid at posting. Dating at posting time also guarantees that VAL-05b passes even if other warehouses of the company posted later-dated movements of the same items during a multi-day count. The count date is kept on the document for reporting, and the variance ledger movements carry both the physical count date and the server posting timestamp. Frozen items and locations stay frozen until the count is posted or cancelled; no historical re-costing occurs (PO decision 2026-12-16).
- **Outputs:** Count sheet, variance report, posted adjustment.
- **Validation:** Every frozen line counted or explicitly marked "not counted" (treated as zero only if confirmed).
- **Exceptions:** `OPNAME_FREEZE_ACTIVE` (on other documents), `VALUATION_SEQUENCE_VIOLATION`, `INVALID_STATUS_TRANSITION`.
- **Authorization:** `inventory.opname.manage`, `inventory.opname.count`, `inventory.opname.approve`
- **Rules:** WHS-08, §9A (surplus at AVG, shortage at AVG), BR-INV-12
- **Dependencies:** FR-INV-04, FR-WHS-08
- **Verification:** Shipment of frozen item fails during count; variance posts correct adjustment; cancel unfreezes without posting.

#### FR-INV-06 · Opening stock · MUST
- **Trace:** PRD INV-06 | WF W02 | UX UX-FRM-03, UX-FDB-07
- **Description:** Opening stock document per warehouse with entered unit cost; once per item × warehouse.
- **Preconditions:** Company has no prior posting for the item in that warehouse.
- **Inputs:** Warehouse, date, lines (item, bin, qty, unit cost) — manual or CSV (FR-MDM-08).
- **Processing:** Post: + qty at entered cost; AVG recalculated (§9A).
- **Outputs:** Posted opening stock; movements.
- **Validation:** Cost ≥ 0 (zero allowed only with reason); date ≤ today.
- **Exceptions:** `OPENING_STOCK_EXISTS`, `VALUATION_SEQUENCE_VIOLATION`.
- **Authorization:** `inventory.opening_stock.post` + `view_cost`
- **Rules:** §9A, BR-INV-11
- **Dependencies:** FR-MDM-08
- **Verification:** Second opening stock for same item × warehouse rejected.

#### FR-INV-07 · Moving weighted average valuation · MUST
- **Trace:** PRD INV-07 | WF W-VAL | UX UX-DET-05
- **Description:** Maintain Q, V, AVG per item × company per §9A, including sequence guard and cost trace.
- **Preconditions:** Stock-affecting posting.
- **Inputs:** Movement direction, qty, cost source, effective date.
- **Processing:** Apply event table; incoming recalculates AVG; outgoing at current AVG (or rule-specified cost); when Q reaches 0 the outgoing value equals remaining V (VAL-06); write VAL-13 record; enforce VAL-05b **across all warehouses, bins and in-transit of the company**.
- **Outputs:** Updated valuation state and cost record.
- **Validation:** VAL-02 invariants.
- **Exceptions:** `VALUATION_SEQUENCE_VIOLATION` (with blocking item, latest date, source document, earliest acceptable date), `NEGATIVE_VALUE_PREVENTED`.
- **Authorization:** n/a (system processing within posting); viewing requires `view_cost`
- **Rules:** D-02, R-03, VAL-01…15, BR-INV-09, BR-INV-12
- **Dependencies:** FR-INV-01
- **Verification:** PRD §9A worked example (steps 1–8) reproduced exactly as an automated fixture; guard triggers when the later movement is in a *different* warehouse of the same company.

#### FR-INV-08 · Stock and valuation cards · MUST
- **Trace:** PRD INV-08 | WF W-VAL | UX UX-DET-04, UX-DET-05
- **Description:** Stock card (running qty per item × warehouse) and valuation card (running Q, V, AVG per item × company with cost trace).
- **Preconditions:** —
- **Inputs:** Item, warehouse/company, date range.
- **Processing:** Ordered by (effective date, sequence); each row links source document; valuation card shows VAL-13 details ("how calculated").
- **Outputs:** Paginated card; export (with `data.export`).
- **Validation:** —
- **Exceptions:** —
- **Authorization:** `inventory.view` (stock card); `view_cost` (valuation card)
- **Rules:** VAL-12, VAL-14
- **Dependencies:** FR-INV-01
- **Verification:** Card shows both document date and posting timestamp; reversed document and reversal both visible.

#### FR-INV-09 · Reorder levels · SHOULD
- **Trace:** PRD INV-09 | WF W05 | UX UX-TBL-05
- **Description:** Reorder level per item × warehouse; "below reorder level" report.
- **Preconditions:** —
- **Inputs:** Item, warehouse, reorder level, optional reorder qty.
- **Processing:** Report lists items where available + open PO qty < reorder level.
- **Outputs:** Report; dashboard attention items.
- **Validation:** Levels ≥ 0.
- **Exceptions:** —
- **Authorization:** `inventory.reorder.manage`, `report.inventory.view`
- **Rules:** —
- **Dependencies:** FR-RPT-01
- **Verification:** Item with available 3, open PO 0, level 5 appears with BELOW_REORDER status.

#### FR-INV-10 · No negative inventory · MUST
- **Trace:** PRD INV-10 | WF W-VAL | UX UX-FDB-03
- **Description:** Reject any posting that would make on-hand, available, in-transit or value negative.
- **Preconditions:** —
- **Inputs:** Posting.
- **Processing:** Check per item × warehouse × bin and per item × company inside the posting transaction.
- **Outputs:** —
- **Validation:** —
- **Exceptions:** `INSUFFICIENT_STOCK`, `INSUFFICIENT_AVAILABLE_STOCK`, `NEGATIVE_VALUE_PREVENTED`.
- **Authorization:** —
- **Rules:** BR-INV-03, C-05
- **Dependencies:** FR-INV-01
- **Verification:** Concurrent issues for the last unit: exactly one succeeds.

---

## 6. Warehouse Management (WHS)

#### FR-WHS-01 · Goods receipt · MUST
- **Trace:** PRD WHS-01 | WF W07 | UX UX-RSP-04, UX-FRM-03, UX-FDB-03
- **Description:** Receive against an approved PO, partially or fully, per line and bin.
- **Preconditions:** PO APPROVED or PARTIALLY_RECEIVED; warehouse in caller scope.
- **Inputs:** PO, warehouse (PO delivery warehouse by default), document date, lines (PO line, qty, UoM, bin), delivery note reference, attachments.
- **Processing:** Post: + qty; value = qty × PO net unit price (excl. recoverable tax, A-14) in base UoM; AVG recalculated; PO line received qty updated; PO status PARTIALLY_RECEIVED/RECEIVED.
- **Outputs:** Posted receipt; movements; "received not invoiced" entry.
- **Validation:** Received cumulative ≤ ordered × (1 + tolerance) (BR-PUR-03); warehouse belongs to PO company.
- **Exceptions:** `OVER_RECEIPT`, `INVALID_STATUS_TRANSITION`, `VALUATION_SEQUENCE_VIOLATION`, `FUTURE_DATED_STOCK_DOCUMENT`, `PERIOD_LOCKED`.
- **Authorization:** `inventory.receipt.post`; reversal `inventory.reversal.post`
- **Rules:** BR-PUR-02, BR-PUR-03, BR-INV-05, VAL-07, VAL-10, BR-INV-11, BR-INV-12
- **Dependencies:** FR-PUR-03, FR-INV-07
- **Verification:** Partial receipts accumulate; exceeding tolerance rejected; reversal blocked after later outgoing movement (REVERSAL_NOT_SAFE).

#### FR-WHS-02 · Warehouse transfer · MUST
- **Trace:** PRD WHS-02 | WF W11 | UX UX-FRM-03, UX-STS-05
- **Description:** Two-step transfer within one company with partial receipt and discrepancy handling.
- **Preconditions:** Origin and destination warehouses in the same company (BR-INV-08).
- **Inputs:** Origin, destination, dispatch date, lines (item, qty, bins); on receipt: receipt date, received qty per line, destination bin; discrepancy reason.
- **Processing:** Dispatch: origin −, in-transit +, carries current AVG as unit cost; Receive: in-transit −, destination +; on close with shortfall: discrepancy movement (− in-transit at dispatch unit cost) as a loss adjustment requiring approval per adjustment tier. Company Q and V unchanged except for losses.
- **Outputs:** Transfer document, movements, statuses IN_TRANSIT / PARTIALLY_RECEIVED / RECEIVED.
- **Validation:** Received ≤ dispatched − already received; receipt date ≥ dispatch date.
- **Exceptions:** `CROSS_COMPANY_REFERENCE`, `INSUFFICIENT_AVAILABLE_STOCK`, `VALUATION_SEQUENCE_VIOLATION`.
- **Authorization:** `inventory.transfer.create`, `inventory.transfer.approve`, `inventory.transfer.dispatch` (origin scope), `inventory.transfer.receive` (destination scope), `inventory.adjustment.approve` (loss)
- **Rules:** BR-INV-06, BR-INV-08, §9A transfer rows, BR-INV-12
- **Dependencies:** FR-INV-04
- **Verification:** Valuation unchanged after transfer; destination-only user cannot dispatch.

#### FR-WHS-03 · Pick list · MUST
- **Trace:** PRD WHS-03 | WF W14 | UX UX-RSP-04, UX-TBL-08
- **Description:** Generate pick lists from confirmed SO lines per warehouse with suggested bins.
- **Preconditions:** SO CONFIRMED/PARTIALLY_SHIPPED with reserved qty in that warehouse.
- **Inputs:** Selection of SO lines or SOs; picker.
- **Processing:** Suggest bins with on-hand (largest quantity first); record picked qty per bin; short pick leaves remainder reserved.
- **Outputs:** Pick list OPEN → IN_PROGRESS → COMPLETED.
- **Validation:** Picked ≤ reserved remaining.
- **Exceptions:** `INVALID_STATUS_TRANSITION`.
- **Authorization:** `warehouse.pick.execute`
- **Rules:** BR-INV-04
- **Dependencies:** FR-SAL-04
- **Verification:** Pick cannot exceed reserved qty.

#### FR-WHS-04 · Packing · SHOULD
- **Trace:** PRD WHS-04 | WF W14 | UX UX-RSP-04
- **Description:** Group picked quantities into packages (count, optional weight).
- **Preconditions:** Pick COMPLETED.
- **Inputs:** Packages with lines.
- **Processing:** Packing is informational; no stock effect.
- **Outputs:** Packing list printable (monochrome).
- **Validation:** Packed ≤ picked.
- **Exceptions:** —
- **Authorization:** `warehouse.pack.execute`
- **Rules:** —
- **Dependencies:** FR-WHS-03
- **Verification:** Packing changes no balance.

#### FR-WHS-05 · Shipment posting · MUST
- **Trace:** PRD WHS-05 | WF W14 | UX UX-FRM-03, UX-FDB-03
- **Description:** Post shipment: decreases on-hand, consumes reservation, records COGS at AVG.
- **Preconditions:** Picked (or directly entered) quantities against reserved SO lines.
- **Inputs:** SO, warehouse, shipment date, lines (SO line, qty, bin), carrier reference (free text).
- **Processing:** − on-hand and − reserved; value = qty × AVG stored on the shipment line (COGS); SO shipped qty and status updated; enables invoicing (D-09).
- **Outputs:** Posted shipment, movements, invoiceable quantities.
- **Validation:** Qty ≤ reserved remaining for the line; the reservation must be **ACTIVE**. A released, expired, consumed or otherwise inactive reservation is rejected (`RESERVATION_RELEASED`); a new reservation can only be obtained through a reservation operation (FR-SAL-04/05) that rechecks availability and authorization (**A-24, approved by PO 2026-12-16**).
- **Exceptions:** `RESERVATION_RELEASED`, `INSUFFICIENT_STOCK`, `OPNAME_FREEZE_ACTIVE`, `VALUATION_SEQUENCE_VIOLATION`, `FUTURE_DATED_STOCK_DOCUMENT`.
- **Authorization:** `warehouse.shipment.post`; reversal `inventory.reversal.post`
- **Rules:** BR-INV-05, BR-SAL-07, §9A shipment row, VAL-09, BR-INV-11, BR-INV-12
- **Dependencies:** FR-SAL-04, FR-WHS-03
- **Verification:** Shipment reversal restores qty and value at original cost; invoiceable qty decreases accordingly (blocked if already invoiced → credit note path).

#### FR-WHS-06 · Bins and bin moves · MUST
- **Trace:** PRD WHS-06 | WF W11 | UX UX-FRM-03
- **Description:** Optional single-level bins; bin-to-bin move document.
- **Preconditions:** Warehouse uses bins (≥ 1 bin defined).
- **Inputs:** Warehouse, date, lines (item, from bin, to bin, qty).
- **Processing:** Post: bin balances change; warehouse qty and value unchanged (BR-INV-10). A bin move is a stock-affecting document, so the future-date rule, the opname freeze **and the sequence guard (VAL-05b, BR-INV-12)** all apply, even though it has no valuation effect. This keeps the as-of-date history consistent.
- **Outputs:** Posted bin move.
- **Validation:** From ≠ to; same warehouse; qty ≤ available in from-bin.
- **Exceptions:** `INSUFFICIENT_AVAILABLE_STOCK`, `OPNAME_FREEZE_ACTIVE`, `FUTURE_DATED_STOCK_DOCUMENT`, `VALUATION_SEQUENCE_VIOLATION`.
- **Authorization:** `inventory.bin_move.post`; bin setup `warehouse.bin.manage`
- **Rules:** BR-INV-10, BR-INV-11, BR-INV-12, D-05
- **Dependencies:** FR-ORG-02
- **Verification:** Bin move leaves V and AVG unchanged.

#### FR-WHS-07 · Handheld task screens · SHOULD
- **Trace:** PRD WHS-07 | WF W07, W14, W17 | UX UX-RSP-04
- **Description:** Mobile-browser task layouts for receive, pick, count, bin move with keyboard-wedge barcode input.
- **Preconditions:** —
- **Inputs:** Scans/typed codes, quantities.
- **Processing:** Same commands and validations as desktop; offline mode not supported.
- **Outputs:** Same documents.
- **Validation:** Same as underlying FRs.
- **Exceptions:** Same as underlying FRs.
- **Authorization:** Same as underlying FRs
- **Rules:** A-07, C-07
- **Dependencies:** FR-MDM-09
- **Verification:** Full receive flow completed at 360 px width.

#### FR-WHS-08 · Opname freeze · MUST
- **Trace:** PRD WHS-08 | WF W17 | UX UX-FDB-03
- **Description:** Items/bins in an active count cannot be moved.
- **Preconditions:** Opname IN_PROGRESS.
- **Inputs:** Any stock posting touching frozen item × bin (or item × warehouse when not using bins).
- **Processing:** Reject; message names the opname document.
- **Outputs:** —
- **Validation:** —
- **Exceptions:** `OPNAME_FREEZE_ACTIVE`.
- **Authorization:** —
- **Rules:** WHS-08
- **Dependencies:** FR-INV-05
- **Verification:** Receipt into frozen bin rejected; other bins unaffected.

---

## 7. Supplier Management (SUP)

#### FR-SUP-01 · Supplier master · MUST
- **Trace:** PRD SUP-01 | WF W06 | UX UX-FRM-01, UX-FRM-09
- **Description:** Maintain suppliers with Indonesian tax identity, contacts, addresses, terms and status.
- **Preconditions:** —
- **Inputs:** Code, legal name, type (business/individual), NPWP (16) / legacy NPWP (15) / NIK (individual) / NITKU (optional), PKP flag, contacts, addresses, payment term, status.
- **Processing:** Save; currency is always company base currency.
- **Outputs:** Supplier; audit (NIK masked).
- **Validation:** FR-L10N-06/07 identifier rules; code unique per tenant.
- **Exceptions:** `IDENTIFIER_FORMAT_INVALID`, `NPWP_NITKU_MISMATCH`.
- **Authorization:** `supplier.manage`, `supplier.view`
- **Rules:** L10N-06…08, NFR-SEC-11
- **Dependencies:** FR-L10N-06
- **Verification:** NITKU entered in NPWP field rejected.

#### FR-SUP-02 · Supplier company enablement · MUST
- **Trace:** PRD SUP-02 | WF W06 | UX UX-FRM-01
- **Description:** Tenant-shared suppliers enabled per company with company-specific terms.
- **Preconditions:** Supplier exists.
- **Inputs:** Companies; per-company payment term.
- **Processing:** As FR-MDM-03.
- **Outputs:** Enablement; audit.
- **Validation:** As FR-MDM-03.
- **Exceptions:** `DEACTIVATION_BLOCKED`.
- **Authorization:** `supplier.manage`
- **Rules:** BR-PUR-01, BR-TEN-04
- **Dependencies:** FR-MDM-03
- **Verification:** PO in company not enabled → `INACTIVE_MASTER_RECORD`.

#### FR-SUP-03 · Supplier status · MUST
- **Trace:** PRD SUP-03 | WF W06, W09 | UX UX-STS-01
- **Description:** ON_HOLD blocks new POs and payments; INACTIVE blocks all new documents.
- **Preconditions:** —
- **Inputs:** Status, reason.
- **Processing:** Evaluated at submit and post of PO, supplier invoice, payment, return.
- **Outputs:** Status; audit.
- **Validation:** Reason mandatory.
- **Exceptions:** `SUPPLIER_ON_HOLD`, `INACTIVE_MASTER_RECORD`.
- **Authorization:** `supplier.status.manage`
- **Rules:** BR-PUR-01
- **Dependencies:** —
- **Verification:** Supplier on hold: PO submit and payment post rejected; receipt against an already approved PO still allowed. **[APPROVED ASSUMPTION A-22, PO 2026-12-16]:** ON_HOLD blocks new POs and new supplier payments, not receipt of goods against an already approved PO. Supplier status changes and every receipt against an ON_HOLD supplier remain audited.

#### FR-SUP-04 · Supplier statement · MUST
- **Trace:** PRD SUP-04 | WF W09 | UX UX-DET-06, UX-TBL-01
- **Description:** Chronological statement of invoices, debit notes, payments, refunds received, open balance and aging.
- **Preconditions:** —
- **Inputs:** Supplier, company, date range.
- **Processing:** Balance per BR-FIN-02.
- **Outputs:** Statement view/export.
- **Validation:** —
- **Exceptions:** —
- **Authorization:** `supplier.view` + `finance.view`
- **Rules:** BR-FIN-02
- **Dependencies:** FR-FIN-13
- **Verification:** Statement closing balance = AP open items.

#### FR-SUP-05 · Bank-detail change control · SHOULD
- **Trace:** PRD SUP-05 | WF W09 | UX UX-FRM-09, UX-APR-04
- **Description:** Supplier bank details changed via proposal + second-person confirmation; masked display.
- **Preconditions:** —
- **Inputs:** Bank name, account number, holder name.
- **Processing:** Proposal pending until confirmed by another authorized user; payments use only confirmed details.
- **Outputs:** Confirmed bank details; audit with masked values.
- **Validation:** Confirmer ≠ proposer.
- **Exceptions:** `SOD_VIOLATION`.
- **Authorization:** `supplier.bank.manage`, `supplier.bank.confirm`, `restricted_data.reveal` (unmask)
- **Rules:** A-12, NFR-SEC-11 (RESTRICTED)
- **Dependencies:** —
- **Verification:** Proposer confirming own change rejected; audit shows `••••1234`.

---

## 8. Purchasing Management (PUR)

#### FR-PUR-01 · Purchase request · MUST
- **Trace:** PRD PUR-01 | WF W05 | UX UX-FRM-03, UX-APR-02
- **Description:** Request items/services with justification; approval per matrix.
- **Preconditions:** Company/branch in scope.
- **Inputs:** Branch, warehouse (for inventory items), needed-by date, lines (item or free-text service description, qty, UoM, estimated price optional), justification, BU.
- **Processing:** DRAFT → PENDING_APPROVAL → APPROVED/REJECTED; withdraw; cancel; ordered qty tracked (FR-PUR-02); CLOSED when fully ordered or closed manually.
- **Outputs:** PR document; approval history.
- **Validation:** CV-01…06; needed-by ≥ document date.
- **Exceptions:** `SOD_VIOLATION`, `INVALID_STATUS_TRANSITION`.
- **Authorization:** `purchase_request.create`, `purchase_request.approve`
- **Rules:** BR-APR-01…05
- **Dependencies:** FR-ORG-05
- **Verification:** Requester cannot approve own PR.

#### FR-PUR-02 · Convert PR to PO · MUST
- **Trace:** PRD PUR-02 | WF W05, W06 | UX UX-TBL-08
- **Description:** Convert approved PR lines (from one or more PRs) into PO lines.
- **Preconditions:** PR APPROVED/PARTIALLY_ORDERED; same company.
- **Inputs:** Selected PR lines, supplier, quantities.
- **Processing:** PO line references PR line; PR ordered qty += PO qty when PO is submitted; reverts on PO cancel.
- **Outputs:** Draft PO.
- **Validation:** PO qty ≤ PR remaining qty (over-ordering requires new PR).
- **Exceptions:** `CROSS_COMPANY_REFERENCE`, `VALIDATION_FAILED`.
- **Authorization:** `purchase_order.create`
- **Rules:** BR-PUR-04
- **Dependencies:** FR-PUR-01
- **Verification:** Two PRs merged into one PO; PR statuses update correctly.

#### FR-PUR-03 · Purchase order · MUST
- **Trace:** PRD PUR-03 | WF W06 | UX UX-FRM-03, UX-FRM-05, UX-APR-02
- **Description:** PO with valid supplier, priced lines with tax, approval by total amount (≤ 3 levels).
- **Preconditions:** Supplier ACTIVE and enabled.
- **Inputs:** Supplier, branch, delivery warehouse, document date, expected date, payment term, lines (item, qty, UoM, unit price, discount %, tax code determined per BR-TAX-03), notes, BU.
- **Processing:** Totals and estimated tax computed server-side (tax version by document date, estimate only); submit → tier by tax-inclusive total → approval chain → APPROVED; printable PO (monochrome).
- **Outputs:** PO, approval history.
- **Validation:** CV-01…06; price ≥ 0; supplier status.
- **Exceptions:** `SUPPLIER_ON_HOLD`, `INACTIVE_MASTER_RECORD`, `SOD_VIOLATION`, `APPROVAL_NOT_AUTHORIZED`.
- **Authorization:** `purchase_order.create`, `purchase_order.approve`
- **Rules:** BR-PUR-01, BR-PUR-02, BR-APR-01…05, D-06
- **Dependencies:** FR-MDM-05, FR-ORG-05
- **Verification:** 150 jt PO requires CM → FIN → TO (seed); same person cannot approve two levels.

#### FR-PUR-04 · PO revision · SHOULD
- **Trace:** PRD PUR-04 | WF W06 | UX UX-DET-02
- **Description:** Change approved PO via numbered revision; re-approval if the total moves above the approved tier.
- **Preconditions:** PO APPROVED or PARTIALLY_RECEIVED.
- **Inputs:** Changed lines/prices/dates, reason.
- **Processing:** Create revision n+1; received quantities preserved; qty cannot go below received; re-approval when tier increases or supplier changes (supplier change not allowed after any receipt).
- **Outputs:** Revision history with diffs.
- **Validation:** New qty ≥ received qty.
- **Exceptions:** `VALIDATION_FAILED`, `APPROVAL_INVALIDATED`.
- **Authorization:** `purchase_order.create`, `purchase_order.approve`
- **Rules:** A-13, BR-APR-05
- **Dependencies:** FR-PUR-03
- **Verification:** Revision raising 9 jt PO to 12 jt triggers tier-2 approval.

#### FR-PUR-05 · Over-receipt control · MUST
- **Trace:** PRD PUR-05 | WF W07 | UX UX-FDB-03
- **Description:** Reject receipts above ordered × (1 + tolerance); tolerance default 0%.
- **Preconditions:** —
- **Inputs:** Receipt lines.
- **Processing:** Check cumulative received per PO line at posting (concurrency-safe).
- **Outputs:** —
- **Validation:** —
- **Exceptions:** `OVER_RECEIPT` (shows ordered, received, attempted).
- **Authorization:** —
- **Rules:** BR-PUR-03
- **Dependencies:** FR-WHS-01
- **Verification:** Two concurrent receipts each within limit but jointly over → one rejected.

#### FR-PUR-06 · Short-close PO · MUST
- **Trace:** PRD PUR-06 | WF W06 | UX UX-MOD-04
- **Description:** Close remaining PO quantity that is no longer expected.
- **Preconditions:** PO APPROVED/PARTIALLY_RECEIVED.
- **Inputs:** Lines or whole PO, reason.
- **Processing:** Remaining qty set to closed; PO CLOSED when all lines closed/received; PR ordered qty unaffected (history).
- **Outputs:** Status change; audit.
- **Validation:** Reason mandatory.
- **Exceptions:** `INVALID_STATUS_TRANSITION`.
- **Authorization:** `purchase_order.close`
- **Rules:** —
- **Dependencies:** —
- **Verification:** Receipts against closed line rejected.

#### FR-PUR-07 · Supplier invoice registration · MUST
- **Trace:** PRD PUR-07 | WF W08 | UX UX-FRM-05, UX-FDB-04, UX-APR-02
- **Description:** Register supplier invoice matched to PO/receipts with own tax snapshot; mismatch requires override approval; PPV reported, no revaluation (R-04).
- **Preconditions:** Supplier enabled; receipts posted for inventory lines.
- **Inputs:** Supplier, supplier invoice number, invoice date (tax date), due date (from term), lines (PO line/receipt line or non-PO line for services), qty, unit price, tax code (determined, overridable with `tax.override`), supplier faktur reference (informational), attachments.
- **Processing:** Match: qty ≤ received − already invoiced (inventory), price vs PO; mismatch → PENDING_APPROVAL (override) else post; posting creates AP open item; PPV = (invoice price − PO price) × qty recorded for reporting; tax snapshot per BR-TAX-10.
- **Outputs:** Posted supplier invoice; AP open item; PPV entries.
- **Validation:** Supplier invoice number unique per supplier × company; invoice date not in locked period.
- **Exceptions:** `INVOICE_MISMATCH`, `PROBABLE_DUPLICATE` (same supplier + number), `PERIOD_LOCKED`.
- **Authorization:** `supplier_invoice.create`, `supplier_invoice.override`
- **Rules:** BR-PUR-04, BR-PUR-05, R-04, BR-TAX-06, BR-TAX-10, BR-TAX-11, BR-FIN-08 (AP open item only, no GL entry)
- **Dependencies:** FR-WHS-01, FR-FIN-14
- **Verification:** Inventory value unchanged after invoice with higher price; PPV report shows difference.

#### FR-PUR-08 · Purchase return · MUST
- **Trace:** PRD PUR-08 | WF W20 | UX UX-FRM-03, UX-APR-02
- **Description:** Return received quantities to supplier; stock relieved at current AVG; debit note at original price; variance recorded (R-05).
- **Preconditions:** Posted receipt with returnable qty.
- **Inputs:** Receipt line(s), qty, reason code, warehouse/bin, return date.
- **Processing:** DRAFT → APPROVED (matrix) → SHIPPED (post outbound: − qty, − qty × AVG) → debit note draft generated (FR-FIN-07) at original PO/invoice price → COMPLETED when debit note posted; variance (original price − AVG) × qty recorded.
- **Outputs:** Return document, movements, debit note draft, variance entry.
- **Validation:** Qty ≤ received − already returned; available in warehouse.
- **Exceptions:** `INSUFFICIENT_AVAILABLE_STOCK`, `VALUATION_SEQUENCE_VIOLATION`, `FUTURE_DATED_STOCK_DOCUMENT`.
- **Authorization:** `purchase_return.create`, `purchase_return.approve`, `purchase_return.ship`, `debit_note.issue`
- **Rules:** R-05, §9A purchase return row, BR-FIN-06, BR-INV-11, BR-INV-12
- **Dependencies:** FR-FIN-07
- **Verification:** PRD worked example step 6 reproduced (debit note 520,000; variance 60,000).

#### FR-PUR-09 · Purchasing reports · MUST
- **Trace:** PRD PUR-09 | WF W06 | UX UX-TBL-01, UX-TBL-07
- **Description:** Open PO, received-not-invoiced, PPV and purchase return variance reports.
- **Preconditions:** —
- **Inputs:** Filters per FR-RPT-02.
- **Processing:** RNI = received value − invoiced value per PO line at PO price.
- **Outputs:** Paginated reports, export.
- **Validation:** —
- **Exceptions:** —
- **Authorization:** `report.purchasing.view`; value columns at cost need `view_cost`
- **Rules:** R-04, R-05
- **Dependencies:** FR-RPT-02
- **Verification:** RNI clears when matching invoice posts.

---

## 9. Sales Management (SAL)

#### FR-SAL-01 · Sales order with server pricing · MUST
- **Trace:** PRD SAL-01 | WF W13 | UX UX-FRM-03, UX-FRM-04, UX-FRM-05
- **Description:** Create SO for an ACTIVE customer; prices, discounts and tax computed by the server.
- **Preconditions:** Customer ACTIVE, enabled for company.
- **Inputs:** Customer, branch, warehouse, document date, requested date, lines (item, qty, UoM, requested discount %), shipping address, BU.
- **Processing:** Price per FR-MDM-04; discount allowed up to role limit (05 §5.3); tax determined (BR-TAX-03) and computed (BR-TAX-07) by document date as estimate; totals computed.
- **Outputs:** Draft SO with computed lines.
- **Validation:** CV-01…06; item sellable; price found.
- **Exceptions:** `INACTIVE_MASTER_RECORD`, `VALIDATION_FAILED` (no price).
- **Authorization:** `sales_order.create`, `price_list.view`
- **Rules:** BR-SAL-01, BR-SAL-02
- **Dependencies:** FR-MDM-04, FR-MDM-05
- **Verification:** Unit price sent by the client is ignored; server price used.

#### FR-SAL-02 · Price and tax snapshot · MUST
- **Trace:** PRD SAL-02 | WF W13 | UX UX-FRM-04
- **Description:** Client prices never trusted; snapshot of price, discount, tax and totals frozen at confirmation.
- **Preconditions:** SO being confirmed.
- **Inputs:** Draft SO.
- **Processing:** Recompute all values server-side; if any differs from what the client displayed, return the recomputed values for re-confirmation (no silent acceptance); on confirmation store immutable snapshot per line.
- **Outputs:** Confirmed SO with snapshot.
- **Validation:** —
- **Exceptions:** `VALIDATION_FAILED` (price changed — re-confirm).
- **Authorization:** `sales_order.create`
- **Rules:** BR-SAL-02, BR-SAL-03
- **Dependencies:** FR-SAL-01
- **Verification:** Price list change after confirmation leaves SO values unchanged.

#### FR-SAL-03 · Discount and credit approval · MUST
- **Trace:** PRD SAL-03 | WF W13 | UX UX-APR-02, UX-FDB-04
- **Description:** Discount over the user's limit or credit-limit breach (WARN mode) routes the SO to approval; BLOCK mode rejects.
- **Preconditions:** SO submitted.
- **Inputs:** SO, customer credit position (FR-CUS-02).
- **Processing:** Evaluate discount per line vs limit; evaluate credit; if exception → PENDING_APPROVAL per matrix; else confirm directly.
- **Outputs:** Approval request or confirmation.
- **Validation:** —
- **Exceptions:** `CREDIT_LIMIT_EXCEEDED` (BLOCK), `SOD_VIOLATION`.
- **Authorization:** `sales_order.approve`
- **Rules:** BR-APR-01…05
- **Dependencies:** FR-CUS-02, FR-ORG-05
- **Verification:** 8% discount by SAL (limit 5%) requires CM approval.

#### FR-SAL-04 · Reservation and backorder on confirmation · MUST
- **Trace:** PRD SAL-04 | WF W12, W13 | UX UX-STS-05, UX-TBL-05
- **Description:** On confirmation reserve available stock per inventory line; shortfall becomes unreserved backorder (D-12).
- **Preconditions:** SO approved or exception-free.
- **Inputs:** SO lines, warehouse.
- **Processing:** Atomically per line: reserve min(qty, available); remainder = backordered qty; line status BACKORDERED if remainder > 0. Non-inventory/service lines not reserved.
- **Outputs:** Reservations; SO CONFIRMED; backorder quantities.
- **Validation:** Reservation ≤ available at that moment (concurrency-safe).
- **Exceptions:** `CONCURRENT_UPDATE` (retry).
- **Authorization:** `sales_order.create`
- **Rules:** BR-SAL-04, BR-INV-04, BR-INV-07
- **Dependencies:** FR-INV-02
- **Verification:** Two SOs confirming the last 5 units concurrently: total reserved = 5, remainder backordered.

#### FR-SAL-05 · Backorder allocation · MUST
- **Trace:** PRD SAL-05 | WF W12 | UX UX-TBL-08, UX-DSH-03
- **Description:** When stock becomes available, authorized users reserve backorders explicitly, oldest-first suggested.
- **Preconditions:** Backordered qty exists; available > 0.
- **Inputs:** Selected backorder lines, qty.
- **Processing:** Suggest by SO confirmation time ascending; reserve atomically; NOTIF-05 to SO owner when stock arrives (event: receipt/transfer/return posting for backordered item).
- **Outputs:** New reservations; updated backorder qty.
- **Validation:** Qty ≤ available and ≤ backordered.
- **Exceptions:** `INSUFFICIENT_AVAILABLE_STOCK`.
- **Authorization:** `sales_order.backorder.allocate`
- **Rules:** BR-SAL-04
- **Dependencies:** FR-SAL-04, FR-NOTIF-05
- **Verification:** No automatic allocation happens without a user action.

#### FR-SAL-06 · Cancellation releases reservations · MUST
- **Trace:** PRD SAL-06 | WF W13 | UX UX-MOD-02
- **Description:** Cancelling an SO or line releases its remaining reservations atomically.
- **Preconditions:** SO not fully shipped.
- **Inputs:** SO/line, reason.
- **Processing:** Cancel unshipped qty; release reservations in same transaction; shipped quantities unaffected; SO CLOSED if remaining shipped lines complete.
- **Outputs:** Status; released reservations.
- **Validation:** Reason mandatory.
- **Exceptions:** `INVALID_STATUS_TRANSITION`.
- **Authorization:** `sales_order.create`
- **Rules:** BR-SAL-05
- **Dependencies:** FR-SAL-04
- **Verification:** Available stock increases by released qty immediately.

#### FR-SAL-07 · Reservation expiry (optional) · SHOULD
- **Trace:** PRD SAL-07 | WF W12 | UX UX-FRM-01
- **Description:** When enabled (default off), background worker releases reservations older than the configured hours.
- **Preconditions:** Company setting on.
- **Inputs:** Expiry hours.
- **Processing:** Job `reservation.expire` releases unpicked reservations; line remainder becomes backordered; NOTIF-04.
- **Outputs:** Released reservations; audit (service identity).
- **Validation:** Hours ≥ 1.
- **Exceptions:** Picked-in-progress quantities are not expired.
- **Authorization:** `tenant.settings.manage` (setting); `system.job.execute`
- **Rules:** D-12, SY-04
- **Dependencies:** FR-ORG-05
- **Verification:** With setting off, no reservation ever expires.

#### FR-SAL-08 · Partial shipment tracking · MUST
- **Trace:** PRD SAL-08 | WF W14 | UX UX-STS-05
- **Description:** SO tracks ordered, reserved, shipped, invoiced, backordered, cancelled qty per line.
- **Preconditions:** —
- **Inputs:** Shipments, invoices.
- **Processing:** Status PARTIALLY_SHIPPED/SHIPPED; CLOSED when shipped + cancelled = ordered and invoicing complete.
- **Outputs:** Line quantities.
- **Validation:** Quantities reconcile: ordered = shipped + reserved-unshipped + backordered + cancelled.
- **Exceptions:** —
- **Authorization:** `sales_order.create` (view)
- **Rules:** BR-SAL-07
- **Dependencies:** FR-WHS-05
- **Verification:** Quantity identity holds after every operation.

#### FR-SAL-09 · Sales return · MUST
- **Trace:** PRD SAL-09 | WF W19 | UX UX-FRM-03, UX-APR-02
- **Description:** Authorize → receive → inspect (sellable or non-sellable) → credit note.
- **Preconditions:** Referenced shipment posted (or unreferenced with permission).
- **Inputs:** Customer, shipment line(s) reference, qty, reason, return date; on receipt: warehouse, bin (sellable or non-sellable), inspection result.
- **Processing:** DRAFT → APPROVED → RECEIVED (post: + qty at original shipment unit cost; unreferenced at AVG) → credit note draft generated (FR-FIN-06) referencing original invoice (if invoiced) → COMPLETED when credit note posted (or when no invoice exists: no credit note, shipment invoiceable qty reduced).
- **Outputs:** Return document, movements, credit note draft.
- **Validation:** Qty ≤ shipped − already returned.
- **Exceptions:** `VALUATION_SEQUENCE_VIOLATION`, `FUTURE_DATED_STOCK_DOCUMENT`, `PERIOD_LOCKED`.
- **Authorization:** `sales_return.create`, `sales_return.approve`, `sales_return.receive`, `sales_return.unreferenced`, `credit_note.issue`
- **Rules:** §9A sales return rows, BR-FIN-06, BR-INV-11, BR-INV-12
- **Dependencies:** FR-FIN-06
- **Verification:** PRD worked example step 5 reproduced; return to non-sellable bin keeps value but not available for SO.

---

## 10. Customer Management (CUS)

#### FR-CUS-01 · Customer master · MUST
- **Trace:** PRD CUS-01 | WF W13 | UX UX-FRM-01, UX-FRM-09
- **Description:** Maintain customers (business/individual) with tax identity, addresses, price list, terms, credit limit, status.
- **Preconditions:** —
- **Inputs:** Code, name, type, NPWP/legacy NPWP/NIK/NITKU, PKP flag, contacts, billing/shipping addresses, group, price list, payment term, credit limit, status.
- **Processing:** Save; enable per company (FR-MDM-03).
- **Outputs:** Customer; audit (NIK and personal contact masked for individuals).
- **Validation:** FR-L10N-06/07.
- **Exceptions:** `IDENTIFIER_FORMAT_INVALID`.
- **Authorization:** `customer.manage`, `customer.view`
- **Rules:** NFR-SEC-11, L10N-06
- **Dependencies:** FR-L10N-06
- **Verification:** Individual customer's NIK masked in audit diff and UI by default.

#### FR-CUS-02 · Credit check · SHOULD
- **Trace:** PRD CUS-02 | WF W13 | UX UX-FDB-04
- **Description:** Exposure = open AR + confirmed unshipped order value − unapplied credits; compare with limit; WARN or BLOCK.
- **Preconditions:** Credit limit set (> 0); no limit = no check.
- **Inputs:** Customer, company, SO total.
- **Processing:** Evaluated at SO submit and confirmation.
- **Outputs:** Warning/approval route or rejection.
- **Validation:** —
- **Exceptions:** `CREDIT_LIMIT_EXCEEDED`.
- **Authorization:** `customer.credit_limit.manage` (set limit)
- **Rules:** BR-FIN-02
- **Dependencies:** FR-SAL-03
- **Verification:** Exposure calculation reproduced in test fixture.

#### FR-CUS-03 · Customer statement and aging · MUST
- **Trace:** PRD CUS-03 | WF W16 | UX UX-DET-06, UX-TBL-01
- **Description:** Statement (invoices, credit notes, payments, refunds) and AR aging buckets (current, 1–30, 31–60, 61–90, > 90 days past due).
- **Preconditions:** —
- **Inputs:** Customer, company, as-of date.
- **Processing:** Balance per BR-FIN-02; aging by due date in company timezone.
- **Outputs:** Statement, aging; export.
- **Validation:** —
- **Exceptions:** —
- **Authorization:** `customer.view` + `finance.view`
- **Rules:** BR-FIN-02
- **Dependencies:** FR-FIN-13
- **Verification:** Statement closing balance = AR open items.

#### FR-CUS-04 · Customer groups · SHOULD
- **Trace:** PRD CUS-04 | WF W13 | UX UX-TBL-07
- **Description:** Groups for price-list defaulting and reporting.
- **Preconditions:** —
- **Inputs:** Group code, name, default price list.
- **Processing:** New customers in a group inherit its price list unless overridden.
- **Outputs:** Groups.
- **Validation:** Unique code.
- **Exceptions:** —
- **Authorization:** `customer.manage`
- **Rules:** —
- **Dependencies:** FR-MDM-04
- **Verification:** Sales report groups by customer group.

---

## 11. Basic Finance Operations (FIN)

#### FR-FIN-01 · Sales invoice · MUST
- **Trace:** PRD FIN-01 | WF W15 | UX UX-FRM-05, UX-DET-01
- **Description:** Invoice inventory lines only from posted shipments; service/non-inventory from SO or directly; posting creates AR.
- **Preconditions:** Invoiceable quantities exist.
- **Inputs:** Customer, SO/shipment(s), invoice date (tax date), lines, payment term, Tax Business Location (from branch link).
- **Processing:** Prices from SO snapshot; tax recomputed for invoice date (BR-TAX-06) and snapshotted with tax identity (BR-TAX-10); number assigned on posting (SD-04); AR open item with due date.
- **Outputs:** Posted invoice; AR open item; printable monochrome invoice with non-certification footer.
- **Validation:** Inventory qty ≤ shipped − invoiced; company non-PKP → no VAT.
- **Exceptions:** `INVOICE_QTY_EXCEEDS_SHIPPED`, `VAT_NOT_ALLOWED_NON_PKP`, `TAX_RULE_NOT_FOUND`, `PERIOD_LOCKED`.
- **Authorization:** `sales_invoice.create`
- **Rules:** D-09, BR-SAL-06, BR-SAL-07, BR-TAX-06…11, BR-FIN-08 (AR open item only, no GL entry)
- **Dependencies:** FR-WHS-05, FR-FIN-14
- **Verification:** Invoicing unshipped inventory qty rejected; changing tax version afterwards leaves the posted invoice unchanged.

#### FR-FIN-02 · Customer payment and allocation · MUST
- **Trace:** PRD FIN-02 | WF W16, W-ALLOC | UX UX-FRM-03, UX-TBL-08
- **Description:** Record customer payment and allocate across open invoices; remainder stays as customer credit.
- **Preconditions:** Customer enabled.
- **Inputs:** Customer, amount, payment date, method (bank transfer, cash, other), reference, allocations (invoice, amount).
- **Processing:** Suggest allocation oldest-due-first; user may change; post (`payment.post`): open items reduced; unallocated amount = customer credit; allocations can be added later to new invoices.
- **Outputs:** Posted payment; allocations; credit balance.
- **Validation:** Σ allocations ≤ amount; each allocation ≤ invoice open balance.
- **Exceptions:** `ALLOCATION_EXCEEDS_BALANCE`, `PROBABLE_DUPLICATE`, `PERIOD_LOCKED`.
- **Authorization:** `payment.create`, `payment.post`
- **Rules:** BR-FIN-01, BR-FIN-02, BR-FIN-03, BR-SAL-06, BR-FIN-08
- **Dependencies:** FR-FIN-04
- **Verification:** 15 jt payment over invoices of 10 jt and 8 jt → 10 jt + 5 jt allocated, invoice 2 PARTIALLY_PAID; or 5 jt credit if user chooses.

#### FR-FIN-03 · Supplier payment and allocation · MUST
- **Trace:** PRD FIN-03 | WF W09, W-ALLOC | UX UX-FRM-03, UX-APR-02
- **Description:** Record supplier payment, approval per matrix, allocate to posted supplier invoices.
- **Preconditions:** Supplier not ON_HOLD/INACTIVE; confirmed bank details (if transfer).
- **Inputs:** Supplier, amount, date, method, reference, allocations.
- **Processing:** DRAFT → PENDING_APPROVAL → APPROVED → POSTED; allocations as FR-FIN-02; unallocated = advance to supplier (supplier credit).
- **Outputs:** Posted payment; AP reduced.
- **Validation:** As FR-FIN-02.
- **Exceptions:** `SUPPLIER_ON_HOLD`, `ALLOCATION_EXCEEDS_BALANCE`, `PROBABLE_DUPLICATE`, `SOD_VIOLATION`.
- **Authorization:** `payment.create`, `payment.approve`, `payment.post`
- **Rules:** BR-FIN-01…03, BR-APR-01
- **Dependencies:** FR-SUP-05, FR-FIN-04
- **Verification:** 60 jt payment requires CM + TO (seed).

#### FR-FIN-04 · Duplicate payment protection · MUST
- **Trace:** PRD FIN-04 | WF W09, W16 | UX UX-FDB-04
- **Description:** Idempotency per submission plus probable-duplicate warning on (counterparty, reference, amount, date ± 0 days).
- **Preconditions:** —
- **Inputs:** Payment/refund being posted.
- **Processing:** Exact replay (same idempotency key) → original result; probable duplicate → `PROBABLE_DUPLICATE` listing the matching document; proceed only with `payment.duplicate_confirm` by a person other than the creator (05 footnote 6) and a reason.
- **Outputs:** Warning or posting.
- **Validation:** —
- **Exceptions:** `PROBABLE_DUPLICATE`, `SOD_VIOLATION`.
- **Authorization:** `payment.duplicate_confirm`
- **Rules:** BR-FIN-03
- **Dependencies:** SD-06
- **Verification:** Double-click submits one payment; identical second payment needs second-person confirmation.

#### FR-FIN-05 · Payment correction by reversal · MUST
- **Trace:** PRD FIN-05 | WF W-ALLOC | UX UX-MOD-02, UX-DET-03
- **Description:** Posted payments/refunds corrected only by reversal; allocations can be undone and redone with audit.
- **Preconditions:** Payment POSTED; period open for the reversal date.
- **Inputs:** Payment, reversal date, reason.
- **Processing:** Reversal document linked; all allocations removed; affected invoices regain open balance; undo-allocation alone keeps payment posted and returns amount to credit.
- **Outputs:** REVERSED status; reversal record; audit.
- **Validation:** Reason mandatory.
- **Exceptions:** `PERIOD_LOCKED`, `INVALID_STATUS_TRANSITION`.
- **Authorization:** `payment.reverse`
- **Rules:** BR-FIN-04
- **Dependencies:** FR-FIN-02/03
- **Verification:** Reversed payment and its reversal both visible on statements; balances restored.

#### FR-FIN-06 · Customer credit note · MUST
- **Trace:** PRD FIN-06 | WF W21 | UX UX-FRM-05, UX-APR-02
- **Description:** Credit note from a sales return or an approved correction; references source invoice (and return); applied to invoices or kept as credit.
- **Preconditions:** Source invoice POSTED.
- **Inputs:** Source invoice, lines (qty and/or price correction), reason code, note date; generated drafts from FR-SAL-09.
- **Processing:** Tax uses the **original invoice line's tax version** (BR-TAX-06) and is snapshotted; approval per matrix; posting reduces AR (applied) or creates customer credit; number on posting (CN).
- **Outputs:** Posted credit note; applications.
- **Validation:** Cumulative notes per source line ≤ original line amount (FIN-09).
- **Exceptions:** `NOTE_EXCEEDS_SOURCE`, `SOD_VIOLATION`, `PERIOD_LOCKED`.
- **Authorization:** `credit_note.issue`, `note.approve`
- **Rules:** BR-FIN-06, BR-SAL-06, BR-TAX-06, BR-TAX-11, D-08
- **Dependencies:** FR-SAL-09, FR-FIN-14
- **Verification:** Credit note after a tax rate change still uses original rate.

#### FR-FIN-07 · Supplier debit note · MUST
- **Trace:** PRD FIN-07 | WF W21 | UX UX-FRM-05, UX-APR-02
- **Description:** Debit note from purchase return or approved correction; references source supplier invoice (and return); reduces AP or creates supplier credit.
- **Preconditions:** Source supplier invoice POSTED (for a return before invoicing: debit note waits until invoice posted, or the return reduces invoiceable qty — see W20).
- **Inputs:** Source supplier invoice, lines, reason, date.
- **Processing:** As FR-FIN-06 mirrored for AP; valued at original purchase price (R-05).
- **Outputs:** Posted debit note; applications.
- **Validation:** Cumulative ≤ source.
- **Exceptions:** `NOTE_EXCEEDS_SOURCE`, `SOD_VIOLATION`.
- **Authorization:** `debit_note.issue`, `note.approve`
- **Rules:** BR-FIN-06, R-05, D-08
- **Dependencies:** FR-PUR-08
- **Verification:** Debit note 520,000 in worked example step 6.

#### FR-FIN-08 · Refunds · MUST
- **Trace:** PRD FIN-08 | WF W22 | UX UX-FRM-03, UX-APR-02
- **Description:** Customer refund (money out) settles customer credit; supplier refund received (money in) settles supplier credit.
- **Preconditions:** Credit balance exists for counterparty × company.
- **Inputs:** Counterparty, amount, date, method, reference, credit items settled (unallocated payment / unapplied note).
- **Processing:** Approval per matrix; posting allocates to credit items; balances updated per BR-FIN-02.
- **Outputs:** Posted refund.
- **Validation:** Amount ≤ selected credit items.
- **Exceptions:** `REFUND_EXCEEDS_CREDIT`, `PROBABLE_DUPLICATE`.
- **Authorization:** `refund.create`, `refund.approve`
- **Rules:** BR-FIN-07, BR-SAL-06, D-08
- **Dependencies:** FR-FIN-06/07
- **Verification:** Refund greater than credit rejected.

#### FR-FIN-09 · Note amount limit · MUST
- **Trace:** PRD FIN-09 | WF W21 | UX UX-FDB-01
- **Description:** Note amounts never exceed the remaining creditable amount of the source.
- **Preconditions:** —
- **Inputs:** Note lines.
- **Processing:** Remaining = original line amount − posted notes − pending notes (pending counted to prevent races).
- **Outputs:** —
- **Validation:** —
- **Exceptions:** `NOTE_EXCEEDS_SOURCE`.
- **Authorization:** —
- **Rules:** BR-FIN-06
- **Dependencies:** FR-FIN-06/07
- **Verification:** Two concurrent notes jointly exceeding source → one rejected.

#### FR-FIN-10 · Invoice void · MUST
- **Trace:** PRD FIN-10 | WF W15, W08 | UX UX-MOD-02
- **Description:** Void only unapplied invoices; otherwise correct via notes.
- **Preconditions:** Invoice POSTED, no allocations/applications.
- **Inputs:** Invoice, reason.
- **Processing:** VOID status; AR/AP open item cancelled; shipped qty becomes invoiceable again (sales).
- **Outputs:** VOID; audit.
- **Validation:** Period of the void date open.
- **Exceptions:** `VOID_NOT_ALLOWED`, `PERIOD_LOCKED`.
- **Authorization:** `sales_invoice.void`, `supplier_invoice.void`
- **Rules:** FIN-10
- **Dependencies:** —
- **Verification:** Invoice with any allocation cannot be voided.

#### FR-FIN-11 · Write-off · SHOULD
- **Trace:** PRD FIN-11 | WF W16 | UX UX-APR-02
- **Description:** Small-balance write-off with approval.
- **Preconditions:** Open balance > 0.
- **Inputs:** Open item(s), amount, reason.
- **Processing:** Approval → post → open item closed by write-off amount.
- **Outputs:** Posted write-off.
- **Validation:** Amount ≤ open balance.
- **Exceptions:** `ALLOCATION_EXCEEDS_BALANCE`, `SOD_VIOLATION`.
- **Authorization:** `write_off.create`, `write_off.approve`
- **Rules:** BR-FIN-02
- **Dependencies:** —
- **Verification:** Invoice shows PAID with write-off component.

#### FR-FIN-12 · Period lock · MUST
- **Trace:** PRD FIN-12 | WF W-ALLOC | UX UX-FRM-07, UX-MOD-03
- **Description:** Per-company lock date; no posting dated on or before it.
- **Preconditions:** —
- **Inputs:** New lock date, reason.
- **Processing:** Moving lock forward: allowed; moving backward (unlocking): requires `period_lock.manage` + reason and notifies Tenant Owners.
- **Outputs:** Lock date; audit.
- **Validation:** Lock date ≤ today.
- **Exceptions:** —
- **Authorization:** `period_lock.manage`
- **Rules:** BR-FIN-05, D-13
- **Dependencies:** SD-09
- **Verification:** Posting dated on lock date rejected.

#### FR-FIN-13 · Finance reports · MUST
- **Trace:** PRD FIN-13 | WF W-ALLOC | UX UX-TBL-01, UX-TBL-10
- **Description:** AR/AP aging, statements, payment and refund registers, note registers, unapplied credits.
- **Preconditions:** —
- **Inputs:** Filters FR-RPT-02; as-of date.
- **Processing:** As-of logic by document date; balances per BR-FIN-02.
- **Outputs:** Reports; export.
- **Validation:** —
- **Exceptions:** —
- **Authorization:** `report.finance.view`, `finance.view`
- **Rules:** BR-FIN-02
- **Dependencies:** FR-RPT-02
- **Verification:** Aging total = sum of open items.

#### FR-FIN-14 · Tax calculation and snapshot · MUST
- **Trace:** PRD FIN-14 | WF W15, W08, W21 | UX UX-FRM-05, UX-DET-01
- **Description:** Line-level tax engine per §9B: determination, methods, inclusive/exclusive, rounding, snapshot, no recalculation after posting.
- **Preconditions:** Tax configuration exists (FR-MDM-05).
- **Inputs:** Line net/gross, item tax category, transaction type, counterparty class, company PKP status, tax date.
- **Processing:** Determine code (priority order; override with `tax.override`, audited); select version by tax date; compute DPP and tax per method; round per line to whole rupiah (A-15); snapshot code, version, method, classification, rate, factor, specified %, mode, net, DPP, tax, rounding, plus tax-identity snapshot; drafts recompute on change.
- **Outputs:** Tax lines and totals per code.
- **Validation:** Factor denominator > 0; version exists for date.
- **Exceptions:** `TAX_RULE_NOT_FOUND`, `VAT_NOT_ALLOWED_NON_PKP`.
- **Authorization:** `tax.override` (override only)
- **Rules:** BR-TAX-01…12, R-10
- **Dependencies:** FR-MDM-05
- **Verification:** Fixtures for each method; inclusive and exclusive give net + tax = gross; 12% × 11/12 applied only to mapped categories.

---

## 12. Reports & Analytics (RPT)

#### FR-RPT-01 · Role dashboards · MUST
- **Trace:** PRD RPT-01 | WF — (no workflow: read-only aggregation) | UX UX-DSH-01, UX-DSH-02, UX-DSH-03, UX-DSH-05
- **Description:** Role-specific dashboards with task queues and KPIs.
- **Preconditions:** —
- **Inputs:** User roles and scopes.
- **Processing:** Warehouse: receipts due, picks open, counts, transfers in transit; Purchasing: PRs to convert, POs awaiting receipt, below reorder; Sales: backorders, orders awaiting approval; Finance: invoices to issue, overdue AR/AP, unapplied credits; Manager: pending approvals, exceptions; Auditor: recent sensitive events.
- **Outputs:** Dashboard widgets (monochrome).
- **Validation:** —
- **Exceptions:** —
- **Authorization:** Each widget requires the permission of its underlying report (`report.inventory.view`, `report.purchasing.view`, `report.sales.view`, `report.finance.view`, `report.control.view`); hidden otherwise
- **Rules:** §4.4 reporting scope
- **Dependencies:** FR-RPT-05
- **Verification:** Warehouse user never sees finance widgets.

#### FR-RPT-02 · Report filters · MUST
- **Trace:** PRD RPT-02 | WF — (no workflow: read-only) | UX UX-TBL-07
- **Description:** Filters: company, branch, BU, warehouse, bin, date range, item/category, counterparty, status.
- **Preconditions:** —
- **Inputs:** Filter values.
- **Processing:** Intersect with caller scopes; cross-company totals labelled "combined" and values combined only for same base currency.
- **Outputs:** Filtered results.
- **Validation:** Date range ≤ configured max for interactive reports (set in 11); larger → background.
- **Exceptions:** —
- **Authorization:** The permission of the report being filtered (`report.inventory.view`, `report.purchasing.view`, `report.sales.view`, `report.finance.view`, `report.control.view`)
- **Rules:** §4.4
- **Dependencies:** —
- **Verification:** Branch-scoped user filtering another branch gets empty result, not error leakage.

#### FR-RPT-03 · Background exports · MUST
- **Trace:** PRD RPT-03 | WF — (no workflow: job) | UX UX-FDB-07, UX-TBL-10
- **Description:** Large exports run as background jobs with notification.
- **Preconditions:** `data.export`.
- **Inputs:** Report + filters.
- **Processing:** Job re-checks permissions (SY-03); cost columns omitted without `view_cost`; RESTRICTED masked.
- **Outputs:** File link (time-limited); NOTIF-03; audit of export.
- **Validation:** Concurrent export limit per user.
- **Exceptions:** `RATE_LIMITED`.
- **Authorization:** `data.export`
- **Rules:** AUD-01 (exports audited), NFR-SEC-11
- **Dependencies:** FR-NOTIF-03
- **Verification:** Export by user without `view_cost` contains no cost columns.

#### FR-RPT-04 · Saved views · SHOULD
- **Trace:** PRD RPT-04 | WF — (no workflow) | UX UX-TBL-03, UX-TBL-07
- **Description:** Users save filter/column layouts per report.
- **Preconditions:** —
- **Inputs:** Name, filters, columns.
- **Processing:** Private to user; applying a view re-applies scope checks.
- **Outputs:** Saved view.
- **Validation:** Unique name per user per report.
- **Exceptions:** —
- **Authorization:** The permission of the report the view belongs to (`report.inventory.view`, `report.purchasing.view`, `report.sales.view`, `report.finance.view`, `report.control.view`); a saved view never widens scope
- **Rules:** —
- **Dependencies:** —
- **Verification:** View saved with a company later out of scope returns only in-scope data.

#### FR-RPT-05 · Data freshness · MUST
- **Trace:** PRD RPT-05 | WF — (no workflow) | UX UX-DSH-04
- **Description:** Dashboards show "as of" timestamp (company timezone).
- **Preconditions:** —
- **Inputs:** —
- **Processing:** Show last refresh; read model lag visible.
- **Outputs:** Timestamp label.
- **Validation:** —
- **Exceptions:** —
- **Authorization:** —
- **Rules:** NFR-PERF-05
- **Dependencies:** —
- **Verification:** Label present on every dashboard widget group.

#### FR-RPT-06 · Locale-aware reporting · MUST
- **Trace:** PRD RPT-06 | WF — (no workflow) | UX UX-L10N-03, UX-TYP-03
- **Description:** Dates and amounts formatted per company locale; period boundaries in company timezone.
- **Preconditions:** —
- **Inputs:** Company locale/timezone.
- **Processing:** "Day" boundaries computed in company timezone; IDR with 0 decimals.
- **Outputs:** Formatted reports.
- **Validation:** —
- **Exceptions:** —
- **Authorization:** —
- **Rules:** L10N-04, L10N-05, R-10
- **Dependencies:** FR-L10N-02
- **Verification:** Transaction at 23:30 WIB (16:30 UTC) falls on the WIB date.

---

## 13. User & Access Management (IAM)

#### FR-IAM-01 · Invite user · MUST
- **Trace:** PRD IAM-01 | WF W03 | UX UX-FRM-01, UX-TBL-01
- **Description:** Invite by email with role(s) and scope(s); single-use, expiring invitation.
- **Preconditions:** Inviter authorized.
- **Inputs:** Email, role assignments (role, scope), message.
- **Processing:** Create invitation (status INVITED, expiry 7 days [set in 11]); send NOTIF-01; pending invitation counts toward multi-tenant status (A-20).
- **Outputs:** Invitation; audit (token never stored in audit).
- **Validation:** Role assignable at scope (05 §2); TA cannot invite TO.
- **Exceptions:** `FORBIDDEN`, `VALIDATION_FAILED`.
- **Authorization:** `tenant.user.invite`, `tenant.user.role_assign`
- **Rules:** AUD-06, MFA-04 (A-20)
- **Dependencies:** FR-NOTIF-01
- **Verification:** Expired invitation cannot be accepted.

#### FR-IAM-02 · Accept invitation · MUST
- **Trace:** PRD IAM-02 | WF W03 | UX UX-SEC-01
- **Description:** Accepting creates or links the global identity and activates membership.
- **Preconditions:** Valid invitation.
- **Inputs:** Invitation link; for new identity: password, name, language; MFA enrollment if role requires.
- **Processing:** Link to existing identity if the email is verified and the user signs in; membership ACTIVE; privileged roles must enroll MFA before access (IAM-06).
- **Outputs:** Membership ACTIVE.
- **Validation:** Password per NFR-SEC-04.
- **Exceptions:** `LINK_INVALID`.
- **Authorization:** Possession of invitation + authentication
- **Rules:** IAM-06
- **Dependencies:** FR-MFA-01
- **Verification:** Used invitation cannot be reused.

#### FR-IAM-03 · Scoped role assignment · MUST
- **Trace:** PRD IAM-03 | WF W03 | UX UX-TBL-01, UX-FRM-01
- **Description:** Assign predefined roles at tenant/company/branch/warehouse scope.
- **Preconditions:** Membership ACTIVE or INVITED.
- **Inputs:** Role, scope unit.
- **Processing:** Effective permission = union of assignments limited to their scope; changes take effect on next request (no stale cache beyond request).
- **Outputs:** Assignment; audit; NOTIF to Owners when TO/TA roles change.
- **Validation:** Role allowed at that scope level; BU not selectable; constraints of 05 footnote ³; the actor may not create, change or remove a role assignment or scope on **their own** membership, including Tenant Owners (AZ-10). Ownership transfer is a separate controlled process (03 §19 S-03-5).
- **Exceptions:** `FORBIDDEN`, `LAST_OWNER`, `SELF_ROLE_ASSIGNMENT_PROHIBITED`.
- **Authorization:** `tenant.user.role_assign`, `tenant.owner.manage`
- **Rules:** AZ-02, AZ-03, AZ-10, BR-TEN-09
- **Dependencies:** 05
- **Verification:** Removing last TO rejected; branch-scoped user sees only branch records.

#### FR-IAM-04 · Predefined system roles · MUST
- **Trace:** PRD IAM-04 | WF W03 | UX UX-LAY-06
- **Description:** Role catalog fixed per 05 §2/§4; not editable by tenants.
- **Preconditions:** —
- **Inputs:** —
- **Processing:** Roles shipped as system data; versioned with the product.
- **Outputs:** Role list.
- **Validation:** —
- **Exceptions:** Any attempt to modify → `FORBIDDEN`.
- **Authorization:** — (read: `tenant.user.role_assign`)
- **Rules:** D-07
- **Dependencies:** 05
- **Verification:** No UI/command exists to create or edit roles.

#### FR-IAM-05 · Disable membership · MUST
- **Trace:** PRD IAM-05 | WF W03 | UX UX-MOD-02
- **Description:** Disabling a membership immediately revokes the user's sessions and tokens for that tenant.
- **Preconditions:** —
- **Inputs:** Membership, reason.
- **Processing:** Status DISABLED; revoke tenant sessions; pending approvals assigned to the user remain pending but the user can no longer decide (re-routing by role).
- **Outputs:** Status; audit.
- **Validation:** Cannot disable last TO; TA cannot disable TO/TA.
- **Exceptions:** `LAST_OWNER`, `FORBIDDEN`.
- **Authorization:** `tenant.user.disable`
- **Rules:** NFR-SEC-05
- **Dependencies:** —
- **Verification:** Next request of disabled user fails authentication for that tenant.

#### FR-IAM-06 · MFA requirement · MUST
- **Trace:** PRD IAM-06 | WF W23 | UX UX-SEC-01, UX-SEC-02
- **Description:** TOTP mandatory for platform roles, TO, TA; tenant may enforce for all.
- **Preconditions:** —
- **Inputs:** Sign-in.
- **Processing:** Privileged user without enrollment is forced to enroll before data access; enforcement setting applies at next sign-in for others.
- **Outputs:** Session with MFA claim.
- **Validation:** —
- **Exceptions:** `MFA_REQUIRED`, `MFA_FACTOR_LOCKED`, `RATE_LIMITED`.
- **Authorization:** `tenant.mfa.policy.manage` (enforcement)
- **Rules:** NFR-SEC-04
- **Dependencies:** FR-MFA-01
- **Verification:** TA without MFA cannot reach any data screen.

#### FR-IAM-07 · Tenant switcher · MUST
- **Trace:** PRD IAM-07 | WF W03 | UX UX-SEC-07, UX-LAY-03
- **Description:** Users with multiple memberships switch tenant explicitly; no cross-tenant mixing.
- **Preconditions:** ≥ 2 ACTIVE memberships.
- **Inputs:** Target tenant.
- **Processing:** New tenant context; all views reload; open drafts of previous tenant not carried over.
- **Outputs:** Context switch; audit.
- **Validation:** Membership ACTIVE.
- **Exceptions:** `NOT_FOUND`.
- **Authorization:** Membership
- **Rules:** BR-TEN-02
- **Dependencies:** —
- **Verification:** No list ever contains records of two tenants.

#### FR-IAM-08 · Approval limits per role · MUST
- **Trace:** PRD IAM-08 | WF W06 | UX UX-APR-05
- **Description:** Approval limits expressed via matrix tiers per company (05 AP-09).
- **Preconditions:** —
- **Inputs:** Matrix configuration.
- **Processing:** At decision time verify approver's role is configured for that level and tier.
- **Outputs:** —
- **Validation:** —
- **Exceptions:** `APPROVAL_NOT_AUTHORIZED`.
- **Authorization:** `tenant.approval_matrix.manage`
- **Rules:** BR-APR-02
- **Dependencies:** FR-ORG-05
- **Verification:** CM cannot approve tier-3 level 3 configured for TO.

#### FR-IAM-09 · Password reset · MUST
- **Trace:** PRD IAM-09 | WF W23 | UX UX-SEC-01
- **Description:** Single-use, short-lived email link; never bypasses MFA; revokes other sessions.
- **Preconditions:** Identity exists (response identical whether or not it exists).
- **Inputs:** Email; new password; TOTP or recovery code at next sign-in.
- **Processing:** Token valid ≤ 60 min [set in 11]; on success revoke other sessions; NOTIF-06.
- **Outputs:** Password changed; audit fact only.
- **Validation:** Password policy.
- **Exceptions:** `RATE_LIMITED`, `LINK_INVALID` (any link that does not work, for whatever reason).
- **Authorization:** Possession of link
- **Rules:** AUD-06, NFR-SEC-04
- **Dependencies:** FR-NOTIF-06
- **Verification:** After reset, sign-in still requires TOTP.

#### FR-IAM-10 · User language preference · MUST
- **Trace:** PRD IAM-10 | WF — (no workflow: preference) | UX UX-L10N-04
- **Description:** Each user selects EN or ID; default EN.
- **Preconditions:** —
- **Inputs:** Language.
- **Processing:** Applies to UI, messages and emails; formatting remains company locale (R-09).
- **Outputs:** Preference.
- **Validation:** EN/ID.
- **Exceptions:** —
- **Authorization:** Self
- **Rules:** R-09, L10N-03
- **Dependencies:** FR-L10N-01
- **Verification:** EN UI shows `Rp 1.500.000` formatting under id-ID locale.

---

## 14. MFA enrollment, recovery and reset (MFA)

#### FR-MFA-01 · Enrollment with recovery codes · MUST
- **Trace:** PRD MFA-01 | WF W23 | UX UX-SEC-01, UX-SEC-02
- **Description:** TOTP enrollment plus 10 single-use recovery codes shown once, stored as salted hashes.
- **Preconditions:** Authenticated (password); enrollment required or chosen.
- **Inputs:** TOTP verification code from authenticator.
- **Processing:** Verify code; persist secret encrypted; generate codes; display once with download/print option; regenerate invalidates prior set.
- **Outputs:** Enrolled factor; audit (fact only).
- **Validation:** Code valid in current time window.
- **Exceptions:** `VALIDATION_FAILED`, `RATE_LIMITED`.
- **Authorization:** Self
- **Rules:** MFA-01, AUD-06
- **Dependencies:** —
- **Verification:** Codes not retrievable after the display screen; regenerated set invalidates old.

#### FR-MFA-02 · Self-service recovery · MUST
- **Trace:** PRD MFA-02 | WF W23 | UX UX-SEC-01, UX-SEC-02
- **Description:** A valid recovery code replaces TOTP once; user must re-enroll; notification and audit.
- **Preconditions:** Password authenticated.
- **Inputs:** Recovery code.
- **Processing:** Consume code; force TOTP re-enrollment before data access; NOTIF-06; prompt regeneration when ≤ 2 left.
- **Outputs:** Session after re-enrollment.
- **Validation:** Code unused and belongs to identity.
- **Exceptions:** `MFA_FACTOR_LOCKED` after repeated failures, `RATE_LIMITED`.
- **Authorization:** Self
- **Rules:** MFA-02, MFA-09
- **Dependencies:** FR-MFA-01
- **Verification:** Same code twice → second fails.

#### FR-MFA-03 · Path T tenant-assisted reset · MUST
- **Trace:** PRD MFA-03 | WF W23 | UX UX-SEC-03, UX-MOD-04
- **Description:** TO/TA reset MFA for single-tenant, non-privileged identities only.
- **Preconditions:** Subject has exactly one membership (this tenant; no INVITED elsewhere) and no administrative role anywhere.
- **Inputs:** Subject, reason, identity verification record (method, reference).
- **Processing:** Eligibility check at request **and** at execution; execute effects per FR-MFA-07.
- **Outputs:** Reset completed; NOTIF-06; audit.
- **Validation:** Executor ≠ subject.
- **Exceptions:** `MFA_RESET_PATH_P_REQUIRED`, `MFA_SELF_RESET_FORBIDDEN`.
- **Authorization:** `tenant.mfa_reset.execute`
- **Rules:** MFA-03, MFA-04, MFA-06, A-20
- **Dependencies:** FR-MFA-06, FR-MFA-07
- **Verification:** Subject with pending invitation elsewhere → blocked.

#### FR-MFA-04 · Path P mandatory for privileged / multi-tenant · MUST
- **Trace:** PRD MFA-04 | WF W23 | UX UX-SEC-03
- **Description:** Platform-controlled reset mandatory for multi-tenant or privileged identities; tenant admins blocked.
- **Preconditions:** —
- **Inputs:** Reset attempt.
- **Processing:** Classifier: multi-tenant (ACTIVE or INVITED > 1 tenant) OR privileged → Path P only; UI shows guidance to contact platform support.
- **Outputs:** —
- **Validation:** —
- **Exceptions:** `MFA_RESET_PATH_P_REQUIRED`.
- **Authorization:** `platform.mfa_reset.initiate`
- **Rules:** MFA-04, R-07
- **Dependencies:** FR-MFA-05
- **Verification:** TA resetting a CM who also belongs to tenant B → blocked.

#### FR-MFA-05 · Path P dual control · MUST
- **Trace:** PRD MFA-05 | WF W23 | UX UX-SEC-03, UX-APR-04
- **Description:** Operator A opens request and records verification; different operator B approves; 24 h expiry; PSA subject needs two other admins.
- **Preconditions:** Request REQUESTED → VERIFIED.
- **Inputs:** Subject identity, reason, verification record; approval decision.
- **Processing:** States REQUESTED → VERIFIED → APPROVED → COMPLETED → RE-ENROLLED; REJECTED/EXPIRED (job `mfa_request.expire`).
- **Outputs:** Completed reset; notifications to subject and affected Tenant Owners.
- **Validation:** B ≠ A; neither = subject.
- **Exceptions:** `SOD_VIOLATION`, `INVALID_STATUS_TRANSITION`.
- **Authorization:** `platform.mfa_reset.initiate`, `platform.mfa_reset.approve`
- **Rules:** MFA-05, AZ-08
- **Dependencies:** FR-MFA-06, FR-MFA-07
- **Verification:** Approval by initiator rejected; unapproved request expires at 24 h.

#### FR-MFA-06 · Identity verification record · MUST
- **Trace:** PRD MFA-06 | WF W23 | UX UX-SEC-03
- **Description:** Out-of-band verification recorded (method, verifier, timestamp, reference), no identity-document copies; reason mandatory; no self-reset.
- **Preconditions:** Before any reset execution.
- **Inputs:** Method (from runbook list), reference text.
- **Processing:** Stored with request; required for transition to VERIFIED (Path P) or execution (Path T).
- **Outputs:** Verification record.
- **Validation:** No file upload field exists for this record.
- **Exceptions:** `VALIDATION_FAILED`, `MFA_SELF_RESET_FORBIDDEN`.
- **Authorization:** Same as reset path
- **Rules:** MFA-06, NFR-SEC-11
- **Dependencies:** —
- **Verification:** Reset without verification record impossible.

#### FR-MFA-07 · Reset effects · MUST
- **Trace:** PRD MFA-07 | WF W23 | UX UX-SEC-01
- **Description:** Atomic: delete TOTP secret, invalidate all recovery codes, revoke all sessions/refresh tokens in every tenant, cancel outstanding reset/enrollment tokens, lock into re-enrollment via password + single-use emailed link (≤ 24 h).
- **Preconditions:** Reset executed.
- **Inputs:** —
- **Processing:** As described; re-enrollment requires both factors of proof.
- **Outputs:** Identity in RE-ENROLLMENT_REQUIRED; link sent to verified email.
- **Validation:** —
- **Exceptions:** Expired link → user requests new link (rate-limited).
- **Authorization:** System effect of authorized reset
- **Rules:** MFA-07
- **Dependencies:** FR-MFA-08
- **Verification:** Old session token rejected immediately after reset; password alone cannot complete re-enrollment.

#### FR-MFA-08 · Verified-channel notification · MUST
- **Trace:** PRD MFA-08 | WF W23 | UX UX-SEC-01
- **Description:** Notify subject at verified email for recovery-code use, reset requested, completed, re-enrolled; also previous email if changed in last 30 days; Tenant Owners for privileged/multi-tenant subjects.
- **Preconditions:** —
- **Inputs:** Event.
- **Processing:** NOTIF-06 dispatch; no secrets/links except the single-use enrollment link to the verified address.
- **Outputs:** Emails; audit of dispatch.
- **Validation:** —
- **Exceptions:** Delivery failure logged and retried; reset not blocked.
- **Authorization:** System
- **Rules:** MFA-08 (A-19 approved)
- **Dependencies:** FR-NOTIF-06
- **Verification:** Email changed 10 days ago → both addresses notified.

#### FR-MFA-09 · Abuse controls · MUST
- **Trace:** PRD MFA-09 | WF W23 | UX UX-FDB-03
- **Description:** Rate limits per identity and IP; lock after repeated failed recovery; alert user and Owners.
- **Preconditions:** —
- **Inputs:** Attempts.
- **Processing:** Thresholds set in 11; lock requires assisted reset.
- **Outputs:** Lock; alerts.
- **Validation:** —
- **Exceptions:** `RATE_LIMITED`, `MFA_FACTOR_LOCKED`.
- **Authorization:** —
- **Rules:** MFA-09, NFR-SEC-07
- **Dependencies:** —
- **Verification:** N+1 failed attempts locks the factor.

#### FR-MFA-10 · MFA audit · MUST
- **Trace:** PRD MFA-10 | WF W23 | UX UX-DET-03
- **Description:** Full event trail without secrets.
- **Preconditions:** —
- **Inputs:** All MFA events.
- **Processing:** Record actors, subject, path, reason, affected tenants, effects counts, notifications.
- **Outputs:** Audit records (platform + each affected tenant).
- **Validation:** Secret scan (AUD-09).
- **Exceptions:** —
- **Authorization:** `audit.view`, `platform.audit.view`
- **Rules:** MFA-10, AUD-06
- **Dependencies:** FR-AUD-01
- **Verification:** Audit contains no TOTP secret, code or link.

---

## 15. Audit Logs (AUD)

#### FR-AUD-01 · Audited operations · MUST
- **Trace:** PRD AUD-01 | WF all | UX UX-DET-03
- **Description:** Append-only audit for authentication, MFA, membership/roles, settings, master data, status transitions, posting/reversal, approvals, exports, support sessions, period-lock and tax changes.
- **Preconditions:** —
- **Inputs:** Domain events.
- **Processing:** Written in the same transaction as the change (no change without its audit record).
- **Outputs:** Audit record.
- **Validation:** —
- **Exceptions:** Audit write failure aborts the business change.
- **Authorization:** —
- **Rules:** BR-AUD-01
- **Dependencies:** FR-AUD-02, FR-AUD-08
- **Verification:** Every command in FR catalogue has an audit assertion in tests.

#### FR-AUD-02 · Audit record content · MUST
- **Trace:** PRD AUD-02 | WF all | UX UX-DET-03
- **Description:** Tenant, company, actor (or service identity; "on behalf of" support session), action, entity, redacted before/after, UTC timestamp, correlation ID, IP, user agent.
- **Preconditions:** —
- **Inputs:** —
- **Processing:** Diffs only for allow-listed fields (FR-AUD-08).
- **Outputs:** —
- **Validation:** —
- **Exceptions:** —
- **Authorization:** —
- **Rules:** AUD-02
- **Dependencies:** —
- **Verification:** Support-session action shows both platform admin and session ID.

#### FR-AUD-03 · Immutability · MUST
- **Trace:** PRD AUD-03 | WF — (no workflow: storage property) | UX — (no UI: no edit/delete affordance exists)
- **Description:** No product function edits or deletes audit records.
- **Preconditions:** —
- **Inputs:** —
- **Processing:** No commands exist; retention purge (FR-AUD-05) is a platform job outside product functions, logged itself.
- **Outputs:** —
- **Validation:** —
- **Exceptions:** —
- **Authorization:** — (no permission exists for audit mutation; by design)
- **Rules:** AUD-03
- **Dependencies:** —
- **Verification:** Permission catalogue contains no audit write permission; attempts via any interface fail.

#### FR-AUD-04 · Audit views · MUST
- **Trace:** PRD AUD-04 | WF — (no workflow: read-only) | UX UX-DET-03, UX-TBL-07
- **Description:** History tab per record and global search for Auditor/Tenant Admin.
- **Preconditions:** —
- **Inputs:** Entity or search filters (actor, action, entity, date range, company).
- **Processing:** Scope-filtered; CONFIDENTIAL values shown only with matching permission (e.g., `view_cost`).
- **Outputs:** Paginated results.
- **Validation:** —
- **Exceptions:** —
- **Authorization:** `audit.view`
- **Rules:** AUD-04, AUD-07
- **Dependencies:** —
- **Verification:** Auditor without `view_cost` sees "changed" for cost fields.

#### FR-AUD-05 · Retention · MUST
- **Trace:** PRD AUD-05 | WF — (no workflow: platform configuration) | UX — (no UI in MVP: platform setting)
- **Description:** Default 7-year retention, configurable by platform.
- **Preconditions:** —
- **Inputs:** Retention years.
- **Processing:** Records older than retention eligible for purge job; purge logged.
- **Outputs:** —
- **Validation:** ≥ 1 year.
- **Exceptions:** —
- **Authorization:** `platform.tenant.configure`
- **Rules:** AUD-05
- **Dependencies:** NFR-PERF-06
- **Verification:** Configuration exists and is documented; purge job audited.

#### FR-AUD-06 · Secrets never stored · MUST
- **Trace:** PRD AUD-06 | WF all | UX — (no UI: data-handling rule)
- **Description:** Passwords/hashes, tokens, cookies, MFA secrets, recovery codes, reset/invite tokens, API keys, keys, Authorization headers never in audit, logs, traces, errors.
- **Preconditions:** —
- **Inputs:** —
- **Processing:** Events recorded as facts (`password_changed: true`).
- **Outputs:** —
- **Validation:** —
- **Exceptions:** —
- **Authorization:** —
- **Rules:** AUD-06, NFR-SEC-08
- **Dependencies:** FR-AUD-08, FR-AUD-09
- **Verification:** Secret-pattern scan zero hits over full test-suite output.

#### FR-AUD-07 · Classification-driven redaction · MUST
- **Trace:** PRD AUD-07 | WF all | UX UX-FRM-09, UX-SEC-06
- **Description:** RESTRICTED masked; CONFIDENTIAL stored but permission-gated.
- **Preconditions:** Field classification defined per entity (catalog in deliverable 09).
- **Inputs:** —
- **Processing:** Mask pattern `••••` + last 4 for identifiers; "changed" marker for diff.
- **Outputs:** —
- **Validation:** —
- **Exceptions:** —
- **Authorization:** `restricted_data.reveal`, `view_cost`
- **Rules:** NFR-SEC-11, R-08
- **Dependencies:** FR-AUD-08
- **Verification:** Bank account change audit shows masked before/after.

#### FR-AUD-08 · Allow-list, pre-persistence redaction · MUST
- **Trace:** PRD AUD-08 | WF all | UX — (no UI: data-handling rule)
- **Description:** Only allow-listed fields audited; redaction before persistence; unknown fields excluded.
- **Preconditions:** —
- **Inputs:** —
- **Processing:** New fields excluded until classified.
- **Outputs:** —
- **Validation:** —
- **Exceptions:** —
- **Authorization:** —
- **Rules:** AUD-08
- **Dependencies:** —
- **Verification:** Adding an unclassified field produces no audit diff for it.

#### FR-AUD-09 · Secret scan · MUST
- **Trace:** PRD AUD-09 | WF — (no workflow: CI and integrity job) | UX — (no UI: results visible in integrity report, FR-RPT-01 control widgets)
- **Description:** CI and daily integrity scan for secret patterns over audit/log output.
- **Preconditions:** —
- **Inputs:** Audit/log samples.
- **Processing:** Pattern rules (token formats, TOTP URIs, password fields).
- **Outputs:** Pass/fail; alert.
- **Validation:** —
- **Exceptions:** Hit fails build / raises alert.
- **Authorization:** `platform.integrity.view`
- **Rules:** AUD-09
- **Dependencies:** NFR-REL-04
- **Verification:** Seeded secret in a test log is detected.

#### FR-AUD-10 · Masked audit export · MUST
- **Trace:** PRD AUD-10 | WF — (no workflow: export job) | UX UX-TBL-10
- **Description:** Audit exports apply masking; unmasked CONFIDENTIAL view audited.
- **Preconditions:** —
- **Inputs:** Filters.
- **Processing:** Background export (FR-RPT-03).
- **Outputs:** File.
- **Validation:** —
- **Exceptions:** —
- **Authorization:** `audit.export`
- **Rules:** AUD-10
- **Dependencies:** FR-RPT-03
- **Verification:** Export contains masked RESTRICTED fields.

---

## 16. Localization (L10N) and Notifications (NOTIF)

#### FR-L10N-01 · Bilingual UI · MUST
- **Trace:** PRD L10N-01 | WF — (no workflow: presentation) | UX UX-L10N-01, UX-L10N-02
- **Description:** EN (default) and ID; all strings from translation resources.
- **Preconditions:** —
- **Inputs:** User language.
- **Processing:** Missing translation falls back to EN and is logged as a defect.
- **Outputs:** Localized UI, messages, statuses, emails.
- **Validation:** CI check: every key present in both languages.
- **Exceptions:** —
- **Authorization:** —
- **Rules:** L10N-01
- **Dependencies:** FR-IAM-10
- **Verification:** Translation completeness check passes for both languages.

#### FR-L10N-02 · Company locale and timezone · MUST
- **Trace:** PRD L10N-02 | WF W02 | UX UX-L10N-03
- **Description:** Locale and timezone per company (id-ID, IDR, Asia/Jakarta default; Makassar, Jayapura); branch timezone override (A-17).
- **Preconditions:** —
- **Inputs:** Locale, timezone; branch override.
- **Processing:** A branch override affects **display only** (times shown for that branch's documents). All date logic (the "today" used by the future-date check, period lock, sequence guard, aging) uses the **company** timezone, so valuation sequencing is consistent across branches (**A-23, approved by PO 2026-12-16**: a branch timezone never changes the authoritative posting date, period-lock interpretation or valuation sequence).
- **Outputs:** Settings.
- **Validation:** Supported list only.
- **Exceptions:** —
- **Authorization:** `tenant.org.manage`
- **Rules:** L10N-02, A-17
- **Dependencies:** —
- **Verification:** Jayapura branch shows local time; future-date check uses company timezone.

#### FR-L10N-03 · Language independent of formatting · MUST
- **Trace:** PRD L10N-03 | WF — (no workflow) | UX UX-L10N-03, UX-L10N-04
- **Description:** Per-user language; formatting per active company locale.
- **Preconditions:** —
- **Inputs:** —
- **Processing:** —
- **Outputs:** —
- **Validation:** —
- **Exceptions:** —
- **Authorization:** —
- **Rules:** R-09
- **Dependencies:** FR-IAM-10
- **Verification:** See FR-IAM-10.

#### FR-L10N-04 · UTC storage, company-timezone logic · MUST
- **Trace:** PRD L10N-04 | WF all | UX UX-TYP-04
- **Description:** Timestamps stored in UTC; date logic (period lock, aging, "today", reports) in company timezone.
- **Preconditions:** —
- **Inputs:** —
- **Processing:** Document dates are calendar dates in company timezone; posting timestamps UTC.
- **Outputs:** —
- **Validation:** —
- **Exceptions:** —
- **Authorization:** —
- **Rules:** L10N-04, VAL-05a
- **Dependencies:** —
- **Verification:** Posting at 00:30 WIB on 1 Jan is dated 1 Jan, timestamp 31 Dec 17:30 UTC.

#### FR-L10N-05 · No hard-coded formats · MUST
- **Trace:** PRD L10N-05 | WF — (no workflow) | UX UX-L10N-03, UX-TYP-03
- **Description:** Locale-aware formatting for numbers, currency, dates, times.
- **Preconditions:** —
- **Inputs:** —
- **Processing:** Formatting library driven by locale; IDR 0 decimals default (R-10).
- **Outputs:** —
- **Validation:** Static check forbids hard-coded format strings in UI code (defined in 12).
- **Exceptions:** —
- **Authorization:** —
- **Rules:** L10N-05, R-10
- **Dependencies:** —
- **Verification:** Switching company locale en-US changes separators without code change.

#### FR-L10N-06 · Indonesian identity fields · MUST
- **Trace:** PRD L10N-06 | WF W02 | UX UX-FRM-09
- **Description:** NPWP (16), legacy NPWP (15), NIK (16), NITKU (22), PKP status/date, NIB; formats configurable.
- **Preconditions:** —
- **Inputs:** Identifier values.
- **Processing:** Digits-only normalization (strip separators); length/composition rules from configuration.
- **Outputs:** Stored normalized; displayed with locale grouping.
- **Validation:** Configured format rules.
- **Exceptions:** `IDENTIFIER_FORMAT_INVALID`.
- **Authorization:** Per owning entity's manage permission
- **Rules:** L10N-06
- **Dependencies:** —
- **Verification:** 15-digit value in NPWP field rejected; accepted in legacy field.

#### FR-L10N-07 · NPWP/NITKU separation · MUST
- **Trace:** PRD L10N-07 | WF W02 | UX UX-FRM-09
- **Description:** Separate fields; NITKU's embedded NPWP checked for consistency with the owner's NPWP.
- **Preconditions:** —
- **Inputs:** NITKU, owner NPWP.
- **Processing:** First 16 digits of NITKU must equal owner NPWP (rule configurable).
- **Outputs:** —
- **Validation:** —
- **Exceptions:** `NPWP_NITKU_MISMATCH`.
- **Authorization:** —
- **Rules:** L10N-07
- **Dependencies:** FR-L10N-06
- **Verification:** NITKU of another taxpayer rejected.

#### FR-L10N-08 · Legacy NPWP · MUST
- **Trace:** PRD L10N-08 | WF W02 | UX UX-FRM-09
- **Description:** Optional legacy 15-digit NPWP, informational, never used on new documents.
- **Preconditions:** —
- **Inputs:** Legacy value.
- **Processing:** Shown in master data; excluded from tax snapshot except as informational field.
- **Outputs:** —
- **Validation:** 15 digits.
- **Exceptions:** `IDENTIFIER_FORMAT_INVALID`.
- **Authorization:** —
- **Rules:** L10N-08
- **Dependencies:** —
- **Verification:** Invoice prints 16-digit NPWP even if legacy exists.

#### FR-L10N-09 · Operational IDs are not tax IDs · MUST
- **Trace:** PRD L10N-09 | WF W02 | UX UX-FRM-09
- **Description:** Branch/warehouse/company codes never derived from or validated against NPWP/NITKU.
- **Preconditions:** —
- **Inputs:** —
- **Processing:** Separate fields and validation; Tax Business Location link explicit.
- **Outputs:** —
- **Validation:** Operational codes follow their own format rules (CV-06). No validation or derivation logic connects them to NPWP/NITKU.
- **Exceptions:** —
- **Authorization:** —
- **Rules:** L10N-09, §4.2a
- **Dependencies:** —
- **Verification:** Changing a branch code never changes any NITKU or tax snapshot.

#### FR-NOTIF-01 · Invitation email · MUST
- **Trace:** PRD NOTIF-01 | WF W01, W03 | UX UX-L10N-01
- **Description:** Invitation email to invitee in their (or tenant default) language.
- **Preconditions:** Invitation created.
- **Inputs:** Invitation.
- **Processing:** Job `notification.send`; single-use link.
- **Outputs:** Email; audit of dispatch (no token).
- **Validation:** —
- **Exceptions:** Retry with backoff.
- **Authorization:** System
- **Rules:** AUD-06
- **Dependencies:** FR-IAM-01
- **Verification:** Email contains link, no other secrets.

#### FR-NOTIF-02 · Approval notifications · MUST
- **Trace:** PRD NOTIF-02 | WF W05, W06, W09, W13 | UX UX-APR-01
- **Description:** In-app + email to next-level approvers on submission/advance; to requester on decision.
- **Preconditions:** Approval event.
- **Inputs:** Document, level, candidate approvers (role in scope).
- **Processing:** All eligible users of the level's role in scope notified; first decision wins; others' tasks cleared.
- **Outputs:** Notifications; inbox items.
- **Validation:** —
- **Exceptions:** No eligible approver → document flagged "no approver available" to TA.
- **Authorization:** System
- **Rules:** BR-APR-01
- **Dependencies:** FR-ORG-05
- **Verification:** Requester not notified as approver of own document.

#### FR-NOTIF-03 · Export ready · MUST
- **Trace:** PRD NOTIF-03 | WF — (no workflow) | UX UX-FDB-07
- **Description:** In-app notice when an export completes.
- **Preconditions:** Job done.
- **Inputs:** Job.
- **Processing:** —
- **Outputs:** Notice with link.
- **Validation:** —
- **Exceptions:** Failed job → failure notice.
- **Authorization:** Requester only
- **Rules:** —
- **Dependencies:** FR-RPT-03
- **Verification:** Link only usable by requester.

#### FR-NOTIF-04 · Reservation expired · SHOULD
- **Trace:** PRD NOTIF-04 | WF W12 | UX UX-DSH-03
- **Description:** In-app notice to SO owner when reservations expire (setting on).
- **Preconditions:** FR-SAL-07 enabled.
- **Inputs:** Expiry event.
- **Processing:** —
- **Outputs:** Notice.
- **Validation:** —
- **Exceptions:** —
- **Authorization:** System
- **Rules:** D-12
- **Dependencies:** FR-SAL-07
- **Verification:** No notices when setting off.

#### FR-NOTIF-05 · Backorder stock available · MUST
- **Trace:** PRD NOTIF-05 | WF W12 | UX UX-DSH-03
- **Description:** In-app notice to SO owner when backordered item becomes available in the SO warehouse.
- **Preconditions:** Backorder exists.
- **Inputs:** Incoming posting event.
- **Processing:** One notice per SO per day maximum.
- **Outputs:** Notice.
- **Validation:** —
- **Exceptions:** —
- **Authorization:** System
- **Rules:** —
- **Dependencies:** FR-SAL-05
- **Verification:** Receipt of backordered item triggers notice.

#### FR-NOTIF-06 · Security notifications · MUST
- **Trace:** PRD NOTIF-06 | WF W23 | UX UX-SEC-01
- **Description:** Emails for recovery-code use, MFA reset requested/completed, re-enrollment, password change; verified + previous address; Owners for privileged/multi-tenant.
- **Preconditions:** Event.
- **Inputs:** —
- **Processing:** Per FR-MFA-08.
- **Outputs:** Emails.
- **Validation:** —
- **Exceptions:** Retry.
- **Authorization:** System
- **Rules:** MFA-08
- **Dependencies:** FR-MFA-08
- **Verification:** See FR-MFA-08.

#### FR-NOTIF-07 · Support access notifications · MUST
- **Trace:** PRD NOTIF-07 | WF W24 | UX UX-SEC-05
- **Description:** Tenant Owners notified when support access is requested, started and ended.
- **Preconditions:** Support session events.
- **Inputs:** —
- **Processing:** In-app + email.
- **Outputs:** Notifications.
- **Validation:** —
- **Exceptions:** —
- **Authorization:** System
- **Rules:** BR-TEN-07, D-11
- **Dependencies:** —
- **Verification:** Session start and auto-expiry at 24 h both notified.

---

## 17. Non-functional verification specifications

Non-functional requirements are not functional behaviors. They are listed here so that every PRD ID traces somewhere. Each one gets a **verification method**, and full detail comes in deliverable 11 (Security & NFR).

| FR ID | PRD | Verification method (summary) | Related FR / doc |
|---|---|---|---|
| FR-NFR-SEC-01 | NFR-SEC-01 | Isolation test suite per resource type (05 §7 BT-01/02/07) | SD-01 |
| FR-NFR-SEC-02 | NFR-SEC-02 | Deny-by-default test: every endpoint without grant → denied | 05 AZ-01 |
| FR-NFR-SEC-03 | NFR-SEC-03 | IDOR suite per scope level (BT-01…05) | 05 §7 |
| FR-NFR-SEC-04 | NFR-SEC-04 | Auth tests: hashing, breached-password check, throttling, MFA | FR-IAM-06, FR-MFA-* |
| FR-NFR-SEC-05 | NFR-SEC-05 | Session revocation tests (disable, password change, MFA reset) | FR-IAM-05, FR-MFA-07 |
| FR-NFR-SEC-06 | NFR-SEC-06 | Validation/encoding tests; fuzzing of inputs | CV-01…06 |
| FR-NFR-SEC-07 | NFR-SEC-07 | Rate-limit tests on auth, MFA, exports | FR-MFA-09, FR-RPT-03 |
| FR-NFR-SEC-08 | NFR-SEC-08 | Secret scanning of repo, bundles, logs | FR-AUD-09 |
| FR-NFR-SEC-09 | NFR-SEC-09 | Configuration review: TLS, at-rest encryption | deliverable 11 |
| FR-NFR-SEC-10 | NFR-SEC-10 | OWASP ASVS L2 checklist at P4 | deliverable 12 |
| FR-NFR-SEC-11 | NFR-SEC-11 | Field classification catalog + masking tests | FR-AUD-07 |
| FR-NFR-REL-01 | NFR-REL-01 | Atomicity and concurrency tests (parallel postings) | SD-07, SD-08 |
| FR-NFR-REL-02 | NFR-REL-02 | Idempotent replay tests | SD-06 |
| FR-NFR-REL-03 | NFR-REL-03 | Job retry tests (duplicate delivery) | 05 §6 |
| FR-NFR-REL-04 | NFR-REL-04 | Daily integrity job: qty, valuation replay (VAL-15), AR/AP, secret scan | FR-INV-07, FR-AUD-09 |
| FR-NFR-REL-05 | NFR-REL-05 | Documented backup/restore + restore drill at P4 | deliverable 12 |
| FR-NFR-REL-06 | NFR-REL-06 | Status-transition history assertions | SD-03 |
| FR-NFR-PERF-01 | NFR-PERF-01 | Review: no unbounded list; tests for paging | UX-TBL-01 |
| FR-NFR-PERF-02 | NFR-PERF-02 | Query plan review at design (09) | deliverable 09 |
| FR-NFR-PERF-03 | NFR-PERF-03 | Heavy operations implemented as jobs | FR-RPT-03, FR-MDM-08 |
| FR-NFR-PERF-04 | NFR-PERF-04 | Multi-instance load test | deliverable 11 |
| FR-NFR-PERF-05 | NFR-PERF-05 | Reporting path isolated; freshness shown | FR-RPT-05 |
| FR-NFR-PERF-06 | NFR-PERF-06 | Archive strategy at design (09) | deliverable 09 |
| FR-NFR-PERF-07 | NFR-PERF-07 | Per-tenant quota tests | deliverable 11 |
| FR-NFR-USA-01 | NFR-USA-01 | Responsive checks at 360/768/1280/1920 | UX-RSP-* |
| FR-NFR-USA-02 | NFR-USA-02 | Design conformance checklist | UX-CHK-* |
| FR-NFR-USA-03 | NFR-USA-03 | Message review in EN and ID | UX-FDB-01 |
| FR-NFR-USA-04 | NFR-USA-04 | WCAG 2.2 AA audit | UX-A11Y-* |
| FR-NFR-USA-05 | NFR-USA-05 | Navigation per role test | UX-LAY-06 |
| FR-NFR-USA-06 | NFR-USA-06 | Task step count benchmarks (receive, pick, approve) | UX-FRM-03, UX-RSP-04 |
| FR-NFR-MNT-01 | NFR-MNT-01 | Log format + redaction tests | FR-AUD-06 |
| FR-NFR-MNT-02 | NFR-MNT-02 | Alert rules for jobs/integrity | deliverable 11 |
| FR-NFR-MNT-03 | NFR-MNT-03 | Feature-flag mechanism present | deliverable 08 |
| FR-NFR-MNT-04 | NFR-MNT-04 | Versioned migrations | deliverable 09 |
| FR-NFR-MNT-05 | NFR-MNT-05 | API versioning | deliverable 10 |
| FR-NFR-MNT-06 | NFR-MNT-06 | Test pyramid coverage report | deliverable 12 |

---

## 18. Deferred PRD requirements (not specified)
| PRD | Title | Reason |
|---|---|---|
| ORG-08 | Tenant closure and purge | LATER (PRD §7.1) |
| MDM-11 | Variants / attribute matrix | LATER |
| INV-11 | Lot/batch/serial/expiry | LATER (D-05); extension points per PRD §5.2 |
| SAL-10 | Quotations | LATER |
| FIN-15 | GL, journals, bank reconciliation | LATER (BR-FIN-08) |
| RPT-07 | Scheduled report email | LATER |
| IAM-11 | Tenant-defined custom roles | LATER (D-07) |
| IAM-12 | SSO / SCIM | LATER |

## 19. Items introduced or settled by this FRS
| ID | Item | Status |
|---|---|---|
| S-03-1 | Document-number formats (SD-04) | Settles PRD §18.3 item, within approved scope |
| S-03-2 | Financial documents numbered on posting (gapless posted numbers) | Settled here |
| **A-22** | Supplier ON_HOLD blocks new POs and payments but not receipt against already-approved POs (FR-SUP-03); status and receipt activity audited | **Approved** by PO 2026-12-16 |
| **A-23** | Branch timezone override is display-only; company timezone is authoritative for document dates, posting-date interpretation, period lock, valuation sequencing and all date-based rules (FR-L10N-02) | **Approved** by PO 2026-12-16 (narrows A-17) |
| **A-24** | Shipment requires an ACTIVE reservation; released, expired or otherwise inactive reservations are rejected; re-reservation only via an operation that rechecks availability and authorization (FR-WHS-05) | **Approved** by PO 2026-12-16 |
| S-03-4 | **Self-role assignment prohibited** (OI-05-2 not approved): no actor, including a Tenant Owner, may change their own role assignment or scope (05 AZ-10, FR-IAM-03) | **Decided** by PO 2026-12-16 |
| S-03-5 | **Ownership transfer** must be a separate controlled and audited process, not ordinary role management | **Decided in principle** by PO 2026-12-16. Process detail and MVP placement are **open** (08 issue AI-01); not yet specified as an FR |
| S-03-6 | Stock-count variance posting rules 1–7 (count date vs posting date, AVG at posting, both dates preserved, freeze until posted/cancelled, company-wide guard, no re-costing) (FR-INV-05) | **Approved** by PO 2026-12-16 |
| S-03-7 | Working defaults (Inter typeface, demo approval tiers, demo numbering formats, seeded demo tax categories) are **initial configurable defaults**, never presented as legal or statutory requirements | **Approved** by PO 2026-12-16 |
| S-03-3 | Seeded demo tax categories: general goods (STANDARD 12% × 11/12), a sector example (FIXED_RATE), exempt goods (EXEMPT), export (ZERO_RATED), non-taxable service (OUT_OF_SCOPE). All illustrative | Settles PRD §18.3 item |

