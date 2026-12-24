# STOCKWISE — 06 Business Process & Workflow Documentation

| Field | Value |
|---|---|
| Document | 06 — Business Process & Workflow Documentation |
| Version | **1.2 — APPROVED** (Approved by PO 2026-12-16; v1.1 records the PO decisions on A-22…A-24, OI-05-1, OI-05-2 and stock-count variance posting; v1.2, 2026-12-24: error code `INVITATION_INVALID` renamed to `LINK_INVALID`, as in 03) |
| Date | 2026-12-16 |
| Baseline | [PRD v1.2](02-prd.md) · [03 FRS](03-functional-requirements.md) · [05 Permissions](05-role-permission-matrix.md) |

## 0. Conventions
- Workflow IDs follow PRD §8 (W01–W24). This document adds **W25** (tenant suspension and reactivation, which traces to ORG-04 / D-14) and four cross-cutting process views:
  - **W-P2P**: purchase-to-pay
  - **W-O2C**: order-to-cash
  - **W-VAL**: inventory valuation and posting
  - **W-ALLOC**: payment allocation and AR/AP balances
- Each workflow documents ten aspects:
  1. Initiator
  2. Responsible actors
  3. Required input
  4. Preconditions
  5. Approval
  6. Status transitions
  7. Inventory impact
  8. Financial impact
  9. Audit
  10. Errors and exceptions
- Exception codes come from 03 §2, and roles from 05 §2.
- **Universal rules** apply to every workflow and are not repeated below:
  - SD-01…SD-14 (03 §1)
  - Every transition is audited with actor, time, from → to and reason
  - A suspended tenant blocks all writes
  - Posting is atomic and idempotent
  - Period lock applies to every posting
  - Stock-affecting postings run the check order of VAL-05e
- Diagrams use Mermaid's neutral (grayscale) theme so that they stay consistent with the monochrome identity.

---

## 1. Cross-cutting process views

### W-P2P · Purchase-to-pay
```mermaid
%%{init: {'theme':'neutral'}}%%
flowchart LR
  PR[W05 Purchase request] -->|approved| PO[W06 Purchase order]
  PO -->|approved| GR[W07 Goods receipt<br/>stock + value]
  GR -->|partial| GR
  GR --> SI[W08 Supplier invoice<br/>AP +]
  SI --> PAY[W09 Supplier payment<br/>AP −]
  GR --> RTP[W20 Purchase return<br/>stock −]
  RTP --> DN[W21 Debit note<br/>AP −]
  DN --> RF[W22 Supplier refund received]
  SI -. mismatch .-> OVR{Override approval}
  OVR --> SI
```
Key controls:
- **Approvals:** PR and PO follow the matrix.
- **Receipts:** a receipt needs an APPROVED PO; over-receipt is rejected (tolerance 0%).
- **Supplier invoices:** the invoice quantity cannot exceed the received quantity; price differences are reported as PPV and do not revalue stock.
- **Payments:** only posted invoices can be settled, and payment requires the supplier not to be ON_HOLD.
- **Returns:** relieve stock at current AVG; the debit note is at the original price; the variance is reported.

### W-O2C · Order-to-cash
```mermaid
%%{init: {'theme':'neutral'}}%%
flowchart LR
  SO[W13 Sales order] -->|confirm| RES[W12 Reserve / backorder]
  RES --> PK[W14 Pick → Pack]
  PK --> SH[W14 Shipment<br/>stock −, COGS]
  SH --> INV[W15 Sales invoice<br/>AR +]
  INV --> PAY[W16 Customer payment<br/>AR −]
  SH --> RTS[W19 Sales return<br/>stock + at original cost]
  RTS --> CN[W21 Credit note<br/>AR − or credit]
  CN --> RF[W22 Customer refund]
  SO -. discount / credit exception .-> APR{Approval}
  APR --> SO
```
Key controls:
- **Pricing:** the server prices every line and snapshots it at confirmation.
- **Reservation:** stock is reserved on confirmation; any shortfall becomes an unreserved backorder.
- **Invoicing:** inventory lines are invoiced only from posted shipments.
- **Allocation:** payments are allocated explicitly; any unallocated amount becomes customer credit.
- **Returns:** stock comes back at the original COGS, and a credit note is issued.

### W-VAL · Inventory valuation and stock posting
**Applies to every stock-affecting posting:** receipt, issue, adjustment, opening stock, opname variance, transfer dispatch/receive/loss, bin move, shipment, purchase return, sales return, reversals.

```mermaid
%%{init: {'theme':'neutral'}}%%
flowchart TD
  A[Post stock document dated D] --> B{D ≤ lock date?}
  B -- yes --> X1[PERIOD_LOCKED<br/>BR-FIN-05]
  B -- no --> C{D > today<br/>company timezone?}
  C -- yes --> X2[FUTURE_DATED_STOCK_DOCUMENT<br/>BR-INV-11]
  C -- no --> D{Any posted movement of an item on this document<br/>with effective date > D<br/>in ANY warehouse, bin or in-transit of the company?}
  D -- yes --> X3[VALUATION_SEQUENCE_VIOLATION<br/>BR-INV-12 / VAL-05b<br/>item · latest date · source doc · earliest acceptable date]
  D -- no --> E{Freeze, quantity and value sufficient?}
  E -- no --> X4[OPNAME_FREEZE_ACTIVE / INSUFFICIENT_STOCK / NEGATIVE_VALUE_PREVENTED]
  E -- yes --> F[Assign valuation sequence per item × company]
  F --> G[Apply §9A rule:<br/>incoming → recalc AVG<br/>outgoing → at AVG or rule cost<br/>reversal → original cost]
  G --> H[Write movement + VAL-13 cost record<br/>Q/V/AVG before → after]
  H --> I[Update balances, document status, links — one atomic transaction]
```

| Aspect | Specification |
|---|---|
| Initiator | The user posting the source document (WH, FIN, CM per document type) |
| Responsible | System (valuation engine), within the posting transaction |
| Input | Document lines (item, warehouse, bin, qty, UoM), document date, cost source |
| Preconditions | Source document approved where required; period open |
| Approval | None for valuation itself (inherited from the source document) |
| Status transitions | Source document → POSTED; reversal → REVERSED (original) + linked reversal document |
| Inventory impact | Per PRD §9A event table: Q and V per item × company; balances per item × warehouse × bin |
| Financial impact | Inventory value, COGS (shipments), consumption (issues), PPV and purchase-return variance (reported; no GL) |
| Audit | Movement + immutable VAL-13 cost record: sequence, effective date, posting timestamp, poster, before/after, cost source, rounding residual |
| Errors | PERIOD_LOCKED → FUTURE_DATED_STOCK_DOCUMENT → VALUATION_SEQUENCE_VIOLATION → OPNAME_FREEZE_ACTIVE / INSUFFICIENT_STOCK / NEGATIVE_VALUE_PREVENTED; REVERSAL_NOT_SAFE (incoming reversal after later outgoing); CONCURRENT_UPDATE (retry, nothing applied). Whole document rejected, never partially posted. |

**Integrity:** daily replay of each item × company stream (VAL-15); quantity ledger = balances; any discrepancy alerts operations. Every rule is covered by automated tests, with the PRD §9A worked example as a fixed fixture.

### W-ALLOC · Payment allocation and balances
```mermaid
%%{init: {'theme':'neutral'}}%%
flowchart TD
  P[Payment posted] --> S{Allocation}
  S -->|to invoices, ≤ open balance| A1[Invoice open balance −<br/>PARTIALLY_PAID / PAID]
  S -->|remainder| C[Counterparty credit]
  N[Credit/debit note posted] --> S2{Application}
  S2 -->|to invoice| A1
  S2 -->|unapplied| C
  C --> RF[Refund W22 settles credit]
  C --> L[Later allocation to new invoice]
  P -. reversal .-> R[All allocations removed<br/>invoices reopened]
  A1 -. undo allocation .-> C
```

| Aspect | Specification |
|---|---|
| Initiator | FIN |
| Responsible | FIN (create/allocate/post); CM/TO (approve supplier payments, notes, refunds per matrix) |
| Input | Counterparty, amount, date, method, reference, allocations (document, amount) |
| Preconditions | Posted open items or a credit balance; counterparty enabled; supplier not ON_HOLD (supplier payments) |
| Approval | Supplier payment, notes, refunds, write-offs per matrix (05 §5.2); customer payments not approved (posting by FIN) |
| Status transitions | Payment DRAFT → (PENDING_APPROVAL → APPROVED) → POSTED → REVERSED; Invoice POSTED → PARTIALLY_PAID → PAID / OVERDUE (derived from due date); Note POSTED → PARTIALLY_APPLIED → APPLIED |
| Inventory impact | None |
| Financial impact | Balance = posted invoices − applied payments − applied notes − write-offs + customer refunds paid (AR) / − supplier refunds received (AP) (BR-FIN-02) |
| Audit | Each allocation, undo, reversal, duplicate confirmation, with actor and reason |
| Errors | ALLOCATION_EXCEEDS_BALANCE, PROBABLE_DUPLICATE (second-person confirmation), REFUND_EXCEEDS_CREDIT, PERIOD_LOCKED, SUPPLIER_ON_HOLD, SOD_VIOLATION |

**Allocation rules:**
- The suggestion order is oldest due date first, then oldest document; the user can override it.
- Allocation is to whole documents or partial amounts.
- Allocations can be made later, from credit.
- An allocation never crosses companies or counterparties.
- OVERDUE is a derived display state: due date < today (company timezone) and open balance > 0.

---

## 2. Workflow specifications

### W01 · Tenant onboarding
| Aspect | Specification |
|---|---|
| Initiator | PSA |
| Responsible | PSA (provision); invited Tenant Owner (accept, enroll MFA) |
| Input | Tenant code, name, Owner email, default language |
| Preconditions | Unique tenant code |
| Approval | None |
| Status transitions | Tenant PROVISIONED → ACTIVE (on Owner acceptance); Invitation INVITED → ACCEPTED / EXPIRED / REVOKED |
| Inventory impact | None |
| Financial impact | None |
| Audit | Platform audit: provision, invitation (no token), acceptance; tenant audit: Owner membership |
| Errors | VALIDATION_FAILED (duplicate code); LINK_INVALID; email delivery retry |

### W02 · Company, branch, BU, warehouse, bin, tax location setup (incl. opening data)
| Aspect | Specification |
|---|---|
| Initiator | TA |
| Responsible | TA (structure, settings, tax configuration); PUR (item/supplier import); FIN (opening stock posting, period lock) |
| Input | Company legal and tax identity (NPWP, legacy NPWP, PKP, NIB), locale/timezone, branches, Tax Business Locations (NITKU), BUs, warehouses, bins, numbering, approval matrix, CSV imports, opening stock |
| Preconditions | Tenant ACTIVE |
| Approval | None (opening stock posted by FIN with `view_cost`) |
| Status transitions | Units ACTIVE ↔ INACTIVE; import job QUEUED → VALIDATED/FAILED → COMMITTED; opening stock DRAFT → POSTED |
| Inventory impact | Opening stock: + qty at entered cost (W-VAL) |
| Financial impact | Inventory value established; base currency locked after first posting |
| Audit | All master/setting changes with before/after; import summary + per-record |
| Errors | DEACTIVATION_BLOCKED, BASE_CURRENCY_LOCKED, IDENTIFIER_FORMAT_INVALID, NPWP_NITKU_MISMATCH, IMPORT_VALIDATION_FAILED, OPENING_STOCK_EXISTS, FUTURE_DATED_STOCK_DOCUMENT |

### W03 · User invitation and role assignment
| Aspect | Specification |
|---|---|
| Initiator | TA or TO |
| Responsible | TA/TO (invite, assign); invitee (accept, MFA if privileged) |
| Input | Email, role(s), scope(s) |
| Preconditions | Inviter holds `tenant.user.invite` / `tenant.user.role_assign`; role allowed at scope |
| Approval | None; TO-only for TO role changes |
| Status transitions | Invitation INVITED → ACCEPTED / EXPIRED / REVOKED; Membership ACTIVE ↔ DISABLED |
| Inventory impact | None |
| Financial impact | None |
| Audit | Invitation, acceptance, role assignment/removal, disable; Owner notification on TO/TA changes |
| Errors | LINK_INVALID, LAST_OWNER, FORBIDDEN (TA assigning TO), SELF_ROLE_ASSIGNMENT_PROHIBITED (AZ-10) |

### W04 · Product registration
| Aspect | Specification |
|---|---|
| Initiator | PUR (or TA) |
| Responsible | PUR (item, UoM, barcodes); TA (tax categories); CM (price lists) |
| Input | Item code, name, type, base UoM, conversions, tax category, company enablement |
| Preconditions | Category and tax category exist |
| Approval | None |
| Status transitions | Item DRAFT → ACTIVE → INACTIVE |
| Inventory impact | Item becomes stockable (inventory type) |
| Financial impact | Default tax determination input |
| Audit | Create/change with before/after |
| Errors | VALIDATION_FAILED, ITEM_ATTRIBUTE_LOCKED, DEACTIVATION_BLOCKED |

### W05 · Purchase request and approval
```mermaid
%%{init: {'theme':'neutral'}}%%
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> PENDING_APPROVAL: submit
  PENDING_APPROVAL --> DRAFT: withdraw
  PENDING_APPROVAL --> APPROVED: all levels approve
  PENDING_APPROVAL --> REJECTED: any level rejects
  DRAFT --> CANCELLED: cancel
  APPROVED --> CANCELLED: cancel (nothing ordered)
  APPROVED --> PARTIALLY_ORDERED: PO submitted (part)
  PARTIALLY_ORDERED --> ORDERED: fully ordered
  APPROVED --> ORDERED: fully ordered
  PARTIALLY_ORDERED --> CLOSED: close remainder
  ORDERED --> CLOSED
```
| Aspect | Specification |
|---|---|
| Initiator | CM, PUR, WH or SAL (`purchase_request.create`) |
| Responsible | Requester; approvers per matrix (seed: CM); PUR converts |
| Input | Branch, warehouse, needed-by date, lines, justification, BU |
| Preconditions | Items purchasable and enabled |
| Approval | Matrix by estimated amount; ≤ 3 sequential levels; SoD |
| Status transitions | See diagram |
| Inventory impact | None |
| Financial impact | None (commitment visibility only) |
| Audit | Submission, decisions (level, actor, time, comment, policy version), conversions |
| Errors | SOD_VIOLATION, APPROVAL_NOT_AUTHORIZED, VALIDATION_FAILED (needed-by), INVALID_STATUS_TRANSITION |

### W06 · Purchase order and approval
```mermaid
%%{init: {'theme':'neutral'}}%%
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> PENDING_APPROVAL: submit
  PENDING_APPROVAL --> APPROVED: CM → FIN → TO (by tier)
  PENDING_APPROVAL --> REJECTED
  PENDING_APPROVAL --> DRAFT: withdraw
  DRAFT --> CANCELLED
  APPROVED --> CANCELLED: no receipts
  APPROVED --> PARTIALLY_RECEIVED: receipt
  PARTIALLY_RECEIVED --> RECEIVED: fully received
  APPROVED --> PENDING_APPROVAL: revision above tier
  PARTIALLY_RECEIVED --> CLOSED: short-close
  RECEIVED --> CLOSED: invoicing complete
```
| Aspect | Specification |
|---|---|
| Initiator | PUR |
| Responsible | PUR; approvers per tier; WH (receipts); FIN (invoices) |
| Input | Supplier, branch, delivery warehouse, dates, payment term, priced lines with determined tax code, BU |
| Preconditions | Supplier ACTIVE (not ON_HOLD), enabled for company |
| Approval | Tier by tax-inclusive total; seed ≤ 10 jt CM; ≤ 100 jt CM→FIN; > 100 jt CM→FIN→TO; revisions re-approve when tier rises |
| Status transitions | See diagram |
| Inventory impact | None until receipt |
| Financial impact | Open commitment (report only) |
| Audit | Decisions, revisions with diffs, short-close reason |
| Errors | SUPPLIER_ON_HOLD, INACTIVE_MASTER_RECORD, SOD_VIOLATION, APPROVAL_NOT_AUTHORIZED, APPROVAL_INVALIDATED, INVALID_STATUS_TRANSITION (cancel after receipt) |

### W07 · Goods receipt (partial) and inventory receiving
| Aspect | Specification |
|---|---|
| Initiator | WH (destination warehouse scope) |
| Responsible | WH; CM/FIN for reversals |
| Input | Approved PO, warehouse, bin per line, document date, received qty, delivery note ref |
| Preconditions | PO APPROVED / PARTIALLY_RECEIVED; line remaining > 0 |
| Approval | None |
| Status transitions | Receipt DRAFT → POSTED → (REVERSED); PO → PARTIALLY_RECEIVED / RECEIVED |
| Inventory impact | + qty at PO net unit price (excl. recoverable VAT); AVG recalculated (W-VAL) |
| Financial impact | Received-not-invoiced increases; no AP until supplier invoice |
| Audit | Posting, cost record, reversal with reason |
| Errors | OVER_RECEIPT, FUTURE_DATED_STOCK_DOCUMENT, VALUATION_SEQUENCE_VIOLATION, PERIOD_LOCKED, OPNAME_FREEZE_ACTIVE, REVERSAL_NOT_SAFE (reversal after later outgoing movement → use purchase return) |

### W08 · Supplier invoice registration *(added workflow)*
```mermaid
%%{init: {'theme':'neutral'}}%%
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> POSTED: matches PO/receipt
  DRAFT --> PENDING_APPROVAL: qty/price mismatch
  PENDING_APPROVAL --> POSTED: CM override approval
  PENDING_APPROVAL --> REJECTED
  POSTED --> PARTIALLY_PAID
  PARTIALLY_PAID --> PAID
  POSTED --> PAID
  POSTED --> VOID: no applications
```
| Aspect | Specification |
|---|---|
| Initiator | FIN |
| Responsible | FIN (register, post); CM (mismatch override) |
| Input | Supplier, supplier invoice no., invoice date (tax date), lines matched to receipt/PO lines or non-PO services, prices, tax code, faktur reference, attachment |
| Preconditions | Receipts posted for inventory lines; supplier enabled |
| Approval | Only on mismatch (override); seed: CM |
| Status transitions | See diagram |
| Inventory impact | None (PPV reported; no revaluation, R-04) |
| Financial impact | + AP open item with due date; tax snapshot; RNI cleared |
| Audit | Matching result, override reason, tax snapshot, void reason |
| Errors | INVOICE_MISMATCH, PROBABLE_DUPLICATE (same supplier + number), PERIOD_LOCKED, TAX_RULE_NOT_FOUND, VOID_NOT_ALLOWED |

### W09 · Supplier payment
| Aspect | Specification |
|---|---|
| Initiator | FIN |
| Responsible | FIN (create, post); approvers per matrix (seed ≤ 50 jt CM; > 50 jt CM→TO) |
| Input | Supplier, amount, date, method, reference, allocations |
| Preconditions | Posted supplier invoices or intent to advance; supplier not ON_HOLD; confirmed bank details for transfers |
| Approval | Matrix; SoD (creator cannot approve) |
| Status transitions | DRAFT → PENDING_APPROVAL → APPROVED → POSTED → (REVERSED) |
| Inventory impact | None |
| Financial impact | − AP via allocation; remainder = supplier advance (credit) (W-ALLOC) |
| Audit | Approvals, allocations, duplicate confirmation, reversal |
| Errors | SUPPLIER_ON_HOLD, ALLOCATION_EXCEEDS_BALANCE, PROBABLE_DUPLICATE, SOD_VIOLATION, PERIOD_LOCKED |

### W10 · Stock issue
| Aspect | Specification |
|---|---|
| Initiator | WH |
| Responsible | WH; approvers by value tier (seed ≤ 1 jt auto; ≤ 25 jt CM; > 25 jt CM→FIN) |
| Input | Warehouse, bin, date, lines, reason code, BU |
| Preconditions | Available stock |
| Approval | Tier by qty × current AVG at submission |
| Status transitions | DRAFT → PENDING_APPROVAL → APPROVED → POSTED → (REVERSED) |
| Inventory impact | − qty at current AVG; AVG unchanged |
| Financial impact | Consumption value (report) |
| Audit | Reason, approvals, cost record |
| Errors | INSUFFICIENT_AVAILABLE_STOCK, OPNAME_FREEZE_ACTIVE, VALUATION_SEQUENCE_VIOLATION, FUTURE_DATED_STOCK_DOCUMENT, SOD_VIOLATION |

### W11 · Warehouse transfer (and bin move)
```mermaid
%%{init: {'theme':'neutral'}}%%
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> APPROVED: submit (auto by default)
  APPROVED --> IN_TRANSIT: dispatch (origin −, in-transit +)
  IN_TRANSIT --> PARTIALLY_RECEIVED: partial receipt
  PARTIALLY_RECEIVED --> RECEIVED: rest received
  IN_TRANSIT --> RECEIVED: full receipt
  PARTIALLY_RECEIVED --> CLOSED: close with discrepancy (loss adjustment)
  DRAFT --> CANCELLED
```
| Aspect | Specification |
|---|---|
| Initiator | WH (origin scope) |
| Responsible | Origin WH (dispatch); destination WH (receive); CM (transfer approval if configured; loss adjustment approval per adjustment tier) |
| Input | Origin, destination (same company), lines, dispatch date; receipt date, received qty, bins; discrepancy reason |
| Preconditions | Available stock at origin; both warehouses in same company |
| Approval | None by default; loss adjustments per adjustment tier |
| Status transitions | See diagram; bin move DRAFT → POSTED |
| Inventory impact | Dispatch: origin −, in-transit + at current AVG; receive: in-transit −, destination + at same cost; loss: − in-transit at dispatch cost; bin move: bin balances only. Company Q/V unchanged except loss |
| Financial impact | None except loss value (report) |
| Audit | Dispatch, receipts, discrepancy, approvals |
| Errors | CROSS_COMPANY_REFERENCE, INSUFFICIENT_AVAILABLE_STOCK, VALUATION_SEQUENCE_VIOLATION (receipt date must also respect the guard), FUTURE_DATED_STOCK_DOCUMENT, receipt date < dispatch date → VALIDATION_FAILED |

### W12 · Stock reservation and backorder
| Aspect | Specification |
|---|---|
| Initiator | System on SO confirmation (by SAL action); SAL/CM for backorder allocation |
| Responsible | System; SAL/CM; SYS for optional expiry |
| Input | SO inventory lines, warehouse |
| Preconditions | SO approved / exception-free |
| Approval | None |
| Status transitions | Reservation ACTIVE → CONSUMED (shipment) / RELEASED (cancel) / EXPIRED (if enabled); SO line BACKORDERED while remainder > 0 |
| Inventory impact | Reserved +, available −; on-hand unchanged |
| Financial impact | Credit exposure includes reserved value |
| Audit | Reservation create/release/expire (service identity), allocations |
| Errors | INSUFFICIENT_AVAILABLE_STOCK (allocation), CONCURRENT_UPDATE |

### W13 · Sales order
| Aspect | Specification |
|---|---|
| Initiator | SAL |
| Responsible | SAL; CM (exceptions); FIN (credit > 100 jt over limit, seed) |
| Input | Customer, branch, warehouse, dates, lines (item, qty, UoM, requested discount), shipping address, BU |
| Preconditions | Customer ACTIVE and enabled; price available |
| Approval | Only for discount over limit or credit exception (WARN mode) |
| Status transitions | DRAFT → PENDING_APPROVAL → CONFIRMED → PARTIALLY_SHIPPED → SHIPPED → CLOSED; CANCELLED (unshipped); REJECTED |
| Inventory impact | Reserve or backorder on confirmation; release on cancel |
| Financial impact | Price/tax snapshot (estimate); invoicing later from shipments |
| Audit | Pricing snapshot, approvals, cancellations |
| Errors | INACTIVE_MASTER_RECORD, CREDIT_LIMIT_EXCEEDED (BLOCK), VALIDATION_FAILED (price changed → re-confirm), SOD_VIOLATION |

### W14 · Picking, packing and shipment
| Aspect | Specification |
|---|---|
| Initiator | WH |
| Responsible | WH; CM/FIN for shipment reversal |
| Input | Confirmed SO lines with reservations; picked qty per bin; packages; shipment date |
| Preconditions | Reserved qty in warehouse |
| Approval | None |
| Status transitions | Pick OPEN → IN_PROGRESS → COMPLETED; Packing informational; Shipment DRAFT → POSTED → (REVERSED) |
| Inventory impact | Shipment: − on-hand, − reserved; − value at AVG = COGS stored on line |
| Financial impact | Shipped qty becomes invoiceable (D-09) |
| Audit | Pick/pack actions, shipment posting, cost record |
| Errors | RESERVATION_RELEASED, INSUFFICIENT_STOCK, OPNAME_FREEZE_ACTIVE, VALUATION_SEQUENCE_VIOLATION, FUTURE_DATED_STOCK_DOCUMENT; reversal of an invoiced shipment blocked → credit note + sales return path |

### W15 · Sales invoice
| Aspect | Specification |
|---|---|
| Initiator | FIN (manual, or drafts generated from posted shipments) |
| Responsible | FIN |
| Input | Customer, shipments/SO lines, invoice date (tax date), payment term, Tax Business Location |
| Preconditions | Invoiceable qty > 0; tax rule exists for date |
| Approval | None |
| Status transitions | DRAFT → POSTED → PARTIALLY_PAID → PAID; OVERDUE (derived); VOID (no applications) |
| Inventory impact | None |
| Financial impact | + AR open item; tax snapshot incl. tax identity; number assigned at posting |
| Audit | Posting, snapshot, void reason |
| Errors | INVOICE_QTY_EXCEEDS_SHIPPED, VAT_NOT_ALLOWED_NON_PKP, TAX_RULE_NOT_FOUND, PERIOD_LOCKED, VOID_NOT_ALLOWED |

### W16 · Customer payment
| Aspect | Specification |
|---|---|
| Initiator | FIN |
| Responsible | FIN |
| Input | Customer, amount, date, method, reference, allocations |
| Preconditions | Customer enabled |
| Approval | None (seed); write-offs per matrix |
| Status transitions | DRAFT → POSTED → (REVERSED) |
| Inventory impact | None |
| Financial impact | − AR via allocation; remainder = customer credit (W-ALLOC) |
| Audit | Allocations, undo, reversal, duplicate confirmation |
| Errors | ALLOCATION_EXCEEDS_BALANCE, PROBABLE_DUPLICATE, PERIOD_LOCKED |

### W17 · Stock opname
```mermaid
%%{init: {'theme':'neutral'}}%%
stateDiagram-v2
  [*] --> PLANNED
  PLANNED --> IN_PROGRESS: freeze (snapshot system qty)
  IN_PROGRESS --> COUNTED: all lines counted / marked
  COUNTED --> PENDING_APPROVAL: submit variances
  PENDING_APPROVAL --> POSTED: approve → adjustment posted, unfreeze
  PENDING_APPROVAL --> COUNTED: rejected → recount
  PLANNED --> CANCELLED
  IN_PROGRESS --> CANCELLED: unfreeze, nothing posted
```
| Aspect | Specification |
|---|---|
| Initiator | WH lead (`inventory.opname.manage`) or CM |
| Responsible | Counters (WH); approver by variance value tier (CM / CM→FIN) |
| Input | Warehouse, scope (bins/items), blind flag, count date (≤ today), counted quantities |
| Preconditions | No other open count overlapping scope |
| Approval | Variance value tier (adjustment matrix) |
| Status transitions | See diagram |
| Inventory impact | Freeze blocks movements of counted items/bins; variance (counted − freeze snapshot) posted as adjustment **dated the posting date** at the AVG current at posting (surplus at AVG / last AVG); count date retained for reporting |
| Financial impact | Variance value (report) |
| Audit | Freeze/unfreeze, counts (who, when), approvals, adjustment |
| Errors | OPNAME_FREEZE_ACTIVE (other documents touching frozen items/bins), INVALID_STATUS_TRANSITION, PERIOD_LOCKED. Dating the variance at posting time keeps VAL-05b satisfied when other warehouses post same-item movements during a multi-day count |

### W18 · Stock adjustment
| Aspect | Specification |
|---|---|
| Initiator | WH |
| Responsible | WH; approvers by value tier; CM/FIN for entered costs |
| Input | Warehouse, bin, date, signed lines, reason code, entered cost (no-history items) |
| Preconditions | — |
| Approval | Tier by |qty| × AVG (seed ≤ 1 jt auto; ≤ 25 jt CM; > 25 jt CM→FIN) |
| Status transitions | DRAFT → PENDING_APPROVAL → APPROVED → POSTED → (REVERSED) |
| Inventory impact | Positive at AVG / last AVG / entered cost; negative at AVG |
| Financial impact | ± stock value (report) |
| Audit | Reason, approvals, cost source |
| Errors | COST_REQUIRED, INSUFFICIENT_STOCK, VALUATION_SEQUENCE_VIOLATION, FUTURE_DATED_STOCK_DOCUMENT, SOD_VIOLATION |

### W19 · Sales return
```mermaid
%%{init: {'theme':'neutral'}}%%
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> APPROVED: CM approval
  DRAFT --> REJECTED
  APPROVED --> RECEIVED: WH receives (sellable or non-sellable bin)
  RECEIVED --> COMPLETED: credit note posted (or no invoice existed)
  DRAFT --> CANCELLED
```
| Aspect | Specification |
|---|---|
| Initiator | SAL |
| Responsible | SAL (create); CM (approve; unreferenced returns); WH (receive/inspect); FIN (credit note, refund) |
| Input | Customer, shipment line reference, qty, reason, return date, inspection result, target bin |
| Preconditions | Shipped qty − returned > 0 |
| Approval | Matrix (seed CM) |
| Status transitions | See diagram |
| Inventory impact | + qty at original shipment unit cost (reverses COGS); unreferenced at AVG; non-sellable location keeps value but not available |
| Financial impact | Credit note referencing original invoice and return → − AR or customer credit → optional refund (W22); if not yet invoiced, invoiceable qty reduced instead |
| Audit | Authorization, receipt, inspection, links to credit note |
| Errors | VALIDATION_FAILED (qty), VALUATION_SEQUENCE_VIOLATION, FUTURE_DATED_STOCK_DOCUMENT, PERIOD_LOCKED, FORBIDDEN (unreferenced without permission) |

### W20 · Purchase return
| Aspect | Specification |
|---|---|
| Initiator | PUR |
| Responsible | PUR (create); CM (approve); WH (ship out); FIN (debit note, supplier refund) |
| Input | Receipt line reference, qty, reason, warehouse/bin, return date |
| Preconditions | Received − returned > 0; stock available |
| Approval | Matrix (seed CM) |
| Status transitions | DRAFT → APPROVED → SHIPPED → COMPLETED; REJECTED; CANCELLED |
| Inventory impact | − qty at **current AVG** (R-05) |
| Financial impact | Debit note at original purchase price → − AP or supplier credit; purchase return variance = (original price − AVG) × qty reported; if not yet invoiced, invoiceable receipt qty reduced and debit note not needed |
| Audit | Approval, shipment, variance, debit note link |
| Errors | INSUFFICIENT_AVAILABLE_STOCK, VALUATION_SEQUENCE_VIOLATION, FUTURE_DATED_STOCK_DOCUMENT, VALIDATION_FAILED (qty) |

### W21 · Credit / debit note handling *(added workflow)*
```mermaid
%%{init: {'theme':'neutral'}}%%
stateDiagram-v2
  [*] --> DRAFT: from return or manual correction
  DRAFT --> PENDING_APPROVAL: submit
  PENDING_APPROVAL --> POSTED: approved (number assigned)
  PENDING_APPROVAL --> REJECTED
  POSTED --> PARTIALLY_APPLIED: applied to invoice(s)
  PARTIALLY_APPLIED --> APPLIED
  POSTED --> APPLIED
  POSTED --> REVERSED: reversal with reason
```
| Aspect | Specification |
|---|---|
| Initiator | FIN (or generated draft from W19/W20) |
| Responsible | FIN (issue, apply); approvers per matrix (seed ≤ 10 jt CM; > 10 jt CM→TO) |
| Input | Source invoice (mandatory), source return (if any), lines (qty/price/tax corrections), reason code, date |
| Preconditions | Source invoice POSTED; remaining creditable amount > 0 |
| Approval | Matrix; SoD |
| Status transitions | See diagram |
| Inventory impact | None (stock effect belongs to the return document) |
| Financial impact | Credit note: − AR or customer credit; debit note: − AP or supplier credit; tax uses the **original invoice line's tax version** and is snapshotted |
| Audit | Source references, approvals, applications, reversal |
| Errors | NOTE_EXCEEDS_SOURCE, SOD_VIOLATION, PERIOD_LOCKED, INVALID_STATUS_TRANSITION |

### W22 · Refund
| Aspect | Specification |
|---|---|
| Initiator | FIN |
| Responsible | FIN; approvers per matrix (seed ≤ 10 jt CM; > 10 jt CM→TO) |
| Input | Counterparty, amount, date, method, reference, credit items to settle |
| Preconditions | Credit balance exists (same counterparty and company) |
| Approval | Matrix |
| Status transitions | DRAFT → PENDING_APPROVAL → POSTED → (REVERSED) |
| Inventory impact | None |
| Financial impact | Customer refund: money out settles customer credit; supplier refund received: money in settles supplier credit; no bank integration |
| Audit | Approvals, settled items, duplicate checks |
| Errors | REFUND_EXCEEDS_CREDIT, PROBABLE_DUPLICATE, SOD_VIOLATION, PERIOD_LOCKED |

### W23 · MFA recovery and reset
```mermaid
%%{init: {'theme':'neutral'}}%%
flowchart TD
  L[User cannot use authenticator] --> RC{Has valid recovery code?}
  RC -- yes --> SR[Self-service recovery<br/>code consumed → re-enroll TOTP<br/>notify verified email]
  RC -- no --> CL{Subject classification}
  CL -->|single-tenant AND no admin role anywhere<br/>no INVITED elsewhere| PT[Path T: TO/TA of that tenant]
  CL -->|multi-tenant incl. pending invitation<br/>OR privileged| PP[Path P: platform]
  PT --> V1[Identity verification record + reason]
  PP --> V2[Operator A: request + verification]
  V2 --> AP{Operator B ≠ A approves within 24 h?}
  AP -- no --> EX[EXPIRED / REJECTED]
  AP -- yes --> EF
  V1 --> EF[Effects, atomic:<br/>delete TOTP · invalidate all recovery codes<br/>revoke all sessions in all tenants<br/>cancel outstanding tokens]
  EF --> NT[Notify verified email<br/>+ previous email if changed ≤ 30 days<br/>+ Tenant Owners for privileged / multi-tenant]
  NT --> RE[Re-enrollment: password + single-use emailed link ≤ 24 h]
```
| Aspect | Specification |
|---|---|
| Initiator | Subject (self-recovery, or request to admin/support); TO/TA (Path T); PSA operator A (Path P) |
| Responsible | Path T: TO/TA; Path P: operator A + different operator B; SYS (expiry, notifications) |
| Input | Recovery code (self); subject, reason, identity-verification record (method, verifier, timestamp, reference) |
| Preconditions | Path T eligibility checked at request and execution; executor ≠ subject; Path P: B ≠ A, neither = subject; PSA subject → two other PSAs |
| Approval | Path P dual control; Path T none beyond the executor's authority |
| Status transitions | REQUESTED → VERIFIED → APPROVED (Path P) → COMPLETED → RE-ENROLLED; REJECTED / EXPIRED |
| Inventory impact | None |
| Financial impact | None |
| Audit | Full event chain without secrets (platform + every affected tenant): request, verification, decision, effects (counts), notifications, re-enrollment |
| Errors | MFA_RESET_PATH_P_REQUIRED, MFA_SELF_RESET_FORBIDDEN, SOD_VIOLATION, MFA_FACTOR_LOCKED, RATE_LIMITED, VALIDATION_FAILED (missing verification) |

### W24 · Support access
| Aspect | Specification |
|---|---|
| Initiator | PSA |
| Responsible | PSA (request, use); Tenant Owner (approve, approve write mode, revoke); SYS (expiry) |
| Input | Tenant, purpose, duration ≤ 24 h, mode |
| Preconditions | Tenant ACTIVE or SUSPENDED |
| Approval | Tenant Owner; write mode needs separate approval and never allows approvals, MFA resets or role changes |
| Status transitions | REQUESTED → APPROVED → ACTIVE → EXPIRED / REVOKED; REJECTED |
| Inventory impact | None (read-only default) |
| Financial impact | None (read-only default) |
| Audit | Every action "platform admin X on behalf of support session Y"; request/approval/expiry |
| Errors | SUPPORT_SESSION_READ_ONLY, VALIDATION_FAILED (> 24 h), FORBIDDEN (TA approving) |

### W25 · Tenant suspension and reactivation *(defined here; traces to ORG-04, D-14)*
```mermaid
%%{init: {'theme':'neutral'}}%%
stateDiagram-v2
  [*] --> PROVISIONED
  PROVISIONED --> ACTIVE: Owner accepts
  ACTIVE --> SUSPENDED: PSA suspends (reason + typed confirmation)
  SUSPENDED --> ACTIVE: PSA reactivates
  SUSPENDED --> CLOSED: (LATER, ORG-08)
```
| Aspect | Specification |
|---|---|
| Initiator | PSA |
| Responsible | PSA; TO/TA (read + export during suspension); SYS (allowed jobs only) |
| Input | Tenant, reason, typed tenant code |
| Preconditions | Correct current status |
| Approval | None (single PSA, audited) |
| Status transitions | See diagram |
| Inventory impact | No new postings while suspended; balances unchanged |
| Financial impact | No new postings; in-flight approvals frozen |
| Audit | Platform audit + tenant audit entries; Owner notification |
| Errors | TENANT_SUSPENDED (all writes), INVALID_STATUS_TRANSITION |

---

## 3. Consistency checks against PRD business rules

| Rule | Where enforced in these workflows |
|---|---|
| BR-TEN-04 same-company references | W06, W07, W11 (transfer), W13, all documents |
| BR-TEN-05 suspension | W25, universal rule |
| BR-TEN-07 support access | W24 |
| BR-INV-03 no negative qty/value | W-VAL, W10, W11, W14, W18, W20 |
| BR-INV-04 available = on-hand − reserved | W12, W14 |
| BR-INV-06 in-transit tracking | W11 |
| BR-INV-08 no cross-company transfer | W11 |
| BR-INV-10 bin moves location only | W11 |
| BR-INV-11 no future-dated stock documents | W-VAL and every stock workflow |
| BR-INV-12 / VAL-05b company-wide back-dating guard | W-VAL (decision node explicitly checks all warehouses, bins, in-transit) |
| VAL-08…10 reversals | W-VAL, W07 (REVERSAL_NOT_SAFE), W14 |
| R-04 PPV, no revaluation | W08 |
| R-05 purchase return at AVG | W20 |
| BR-PUR-03 over-receipt | W07 |
| BR-SAL-04/05 reservation, release | W12, W13 |
| BR-SAL-07 / D-09 invoice from shipments | W15 |
| BR-FIN-01…08 | W-ALLOC, W09, W16, W21, W22 |
| BR-TAX-06/10/11 tax version and snapshots | W08, W15, W21 |
| BR-APR-01…05 | W05, W06, W09, W10, W13, W17–W22 |
| MFA-01…10 | W23 |
