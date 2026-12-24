# STOCKWISE — 04 User Stories & Acceptance Criteria

| Field | Value |
|---|---|
| Document | 04 — User Stories & Acceptance Criteria |
| Version | **1.2 — APPROVED** (Approved by PO 2026-12-16; v1.1 records the PO decisions on A-22…A-24, OI-05-1, OI-05-2 and stock-count variance posting; v1.2, 2026-12-24: error code `INVITATION_INVALID` renamed to `LINK_INVALID`, as in 03) |
| Date | 2026-12-16 |
| Baseline | [PRD v1.2](02-prd.md) · [03 FRS](03-functional-requirements.md) · [05 Permissions](05-role-permission-matrix.md) |

## 0. Conventions
- Format: **As a** [role], **I want** [capability], **so that** [business value].
- Every story lists its **objective**, **preconditions**, **related FR IDs** and acceptance criteria in **Given / When / Then** form.
- Each acceptance criterion is tagged:
  - **[P]**: positive scenario
  - **[N]**: negative scenario
  - **[E]**: edge case
  - **[A]**: authorization check

  Every story has at least one of each tag.
- AC IDs are `<story>-AC<n>` (e.g., `US-INV-04-AC2`).
- Roles use 05 codes:
  - Platform and tenant administration: PSA, TO, TA
  - Operations: CM, PUR, WH, SAL, FIN
  - Read-only: AUD (AUDX = AUD with export)
  - Background worker: SYS
- Seed approval matrix and discount limits are from 05 §5.2/5.3. Amounts are in IDR; "jt" = juta (1,000,000).
- Fixture **"Company A"**: tenant T1; branches HO and SBY; warehouses WH-JKT (branch HO) and WH-SBY (branch SBY); item X (inventory), item SVC (service).

---

## 1. Organization Management

### US-ORG-01 · Provision a tenant
**As a** Platform Super Administrator, **I want** to create a tenant and invite its Owner, **so that** a new organization can start using STOCKWISE under a controlled onboarding process.
- **Objective:** controlled onboarding (D-10) · **Preconditions:** PSA signed in with MFA · **Related FR:** FR-ORG-01, FR-IAM-01, FR-NOTIF-01
- **AC1 [P]** Given a unique tenant code "ACME" and an Owner email, When PSA provisions the tenant, Then the tenant is PROVISIONED, an invitation email is sent, and a platform audit record exists.
- **AC2 [P]** Given the Owner accepts the invitation and enrolls MFA, When acceptance completes, Then the tenant becomes ACTIVE and the Owner has role TO at tenant scope.
- **AC3 [N]** Given tenant code "ACME" already exists, When PSA provisions another "ACME", Then the request fails with `VALIDATION_FAILED` and nothing is created.
- **AC4 [E]** Given the invitation expired unused, When PSA re-sends it, Then a new single-use invitation is issued and the old link returns `LINK_INVALID`.
- **AC5 [A]** Given a Tenant Administrator of another tenant, When they attempt to provision a tenant, Then the action is denied; and Given PSA after provisioning, When PSA opens any business record of ACME, Then `NOT_FOUND` is returned (BR-TEN-07).

### US-ORG-02 · Set up company, branches, warehouses and tax locations
**As a** Tenant Administrator, **I want** to define companies, branches, warehouses, bins and Tax Business Locations, **so that** operations and tax identity reflect our real structure.
- **Objective:** correct organizational model (R-01, R-02, §4.2a) · **Preconditions:** tenant ACTIVE · **Related FR:** FR-ORG-02, FR-ORG-03, FR-ORG-07, FR-L10N-02, FR-L10N-06, FR-L10N-07, FR-L10N-08, FR-L10N-09
- **AC1 [P]** Given TA creates "Company A" with NPWP of 16 digits, When saved, Then branch "Head Office" and a head-office Tax Business Location are created automatically, with currency IDR, locale id-ID, timezone Asia/Jakarta by default.
- **AC2 [P]** Given branch SBY linked to a Tax Business Location with a 22-digit NITKU whose first 16 digits equal the company NPWP, When saved, Then the link is stored and the branch code "SBY" remains independent of the NITKU.
- **AC3 [N]** Given a 22-digit value is entered in the NPWP field, When saved, Then `IDENTIFIER_FORMAT_INVALID`; and Given a NITKU of another taxpayer, Then `NPWP_NITKU_MISMATCH`.
- **AC4 [N]** Given WH-SBY holds stock, When TA deactivates it, Then `DEACTIVATION_BLOCKED` lists the stock positions.
- **AC5 [E]** Given the company has posted a document, When TA changes base currency, Then `BASE_CURRENCY_LOCKED`; and Given a 15-digit legacy NPWP, When entered in the legacy field, Then it is accepted and not printed on new invoices.
- **AC6 [E]** Given only one active branch, When TA deactivates it, Then `DEACTIVATION_BLOCKED`.
- **AC7 [A]** Given a Company Manager, When they try to create a warehouse, Then the action is denied (`FORBIDDEN`); bins may be created by CM (`warehouse.bin.manage`).

### US-ORG-03 · Configure approval matrix and operational settings
**As a** Tenant Administrator, **I want** to configure approval tiers and operational settings per company, **so that** controls match our policies without a workflow designer.
- **Objective:** configurable approvals (D-06, BR-APR-01) · **Preconditions:** company exists · **Related FR:** FR-ORG-05, FR-IAM-08
- **AC1 [P]** Given TA defines PO tiers ≤ 10 jt (CM), 10–100 jt (CM→FIN), > 100 jt (CM→FIN→TO), When saved, Then policy version v(n+1) becomes effective for new submissions.
- **AC2 [N]** Given TA adds a fourth level, When saved, Then `VALIDATION_FAILED` (max 3 levels).
- **AC3 [N]** Given overlapping tiers (0–10 jt and 5–20 jt), When saved, Then `VALIDATION_FAILED`.
- **AC4 [E]** Given a PO submitted under v3, When the matrix changes to v4, Then that PO continues under v3.
- **AC5 [E]** Given reservation expiry is left at default, When an SO is confirmed, Then no reservation ever expires (D-12).
- **AC6 [A]** Given a Company Manager, When they edit the matrix, Then denied.

### US-ORG-04 · Suspend and reactivate a tenant
**As a** Platform Super Administrator, **I want** to suspend a tenant, **so that** no new business operations occur while the tenant remains able to read and export its data.
- **Objective:** D-14 · **Preconditions:** tenant ACTIVE · **Related FR:** FR-ORG-04, FR-ORG-06
- **AC1 [P]** Given PSA enters a reason and types the tenant code, When suspending, Then status SUSPENDED, Tenant Owners are notified, and a platform audit record exists.
- **AC2 [N]** Given suspension, When any member creates, submits, approves, posts or reverses a document, Then `TENANT_SUSPENDED`.
- **AC3 [P]** Given suspension, When TO requests a full export, Then the export job runs and completes.
- **AC4 [E]** Given a PO pending level-2 approval at suspension time, When the approver tries to decide, Then `TENANT_SUSPENDED`; after reactivation the PO is still pending at level 2.
- **AC5 [E]** Given a typed confirmation that does not match, When suspending, Then nothing changes.
- **AC6 [A]** Given a Tenant Owner, When attempting to suspend or reactivate their own tenant, Then denied.

### US-ORG-05 · Export tenant data
**As a** Tenant Owner, **I want** a complete machine-readable export, **so that** we keep control of our data, including during suspension.
- **Objective:** data portability · **Preconditions:** `tenant.data_export` · **Related FR:** FR-ORG-06, FR-RPT-03, FR-NOTIF-03
- **AC1 [P]** Given TO requests export, When the job completes, Then a time-limited link appears and the export includes master data, documents, ledger, valuation, open items and masked audit.
- **AC2 [N]** Given an export already running for the tenant, When a second is requested, Then `RATE_LIMITED`.
- **AC3 [E]** Given the export contents, When scanned, Then no SECRET values are found and RESTRICTED fields are masked.
- **AC4 [A]** Given a CM, When requesting a full tenant export, Then denied; and Given another user obtains the link, When opening it, Then access is refused.

---

## 2. Product & Master Data

### US-MDM-01 · Register an item with units of measure
**As a** Purchasing Staff, **I want** to register items with type, UoM conversions and barcodes, **so that** they can be bought, stocked and sold correctly.
- **Objective:** clean master data · **Preconditions:** tenant ACTIVE · **Related FR:** FR-MDM-01, FR-MDM-02, FR-MDM-03, FR-MDM-09, FR-MDM-10
- **AC1 [P]** Given item X with base UoM PCS and UoM BOX = 12 PCS, enabled for Company A, When a receipt of 2 BOX posts, Then the ledger shows +24 PCS.
- **AC2 [N]** Given item X has a posted receipt, When PUR changes its base UoM or type, Then `ITEM_ATTRIBUTE_LOCKED`.
- **AC3 [N]** Given tracking mode "LOT" is selected, When saved, Then `VALIDATION_FAILED` (MVP supports NONE only).
- **AC4 [E]** Given item X is enabled only in Company A, When a Company B document references it, Then `INACTIVE_MASTER_RECORD`.
- **AC5 [E]** Given a duplicate barcode, When saved, Then `VALIDATION_FAILED`.
- **AC6 [A]** Given a Warehouse Staff, When creating an item, Then denied; they can view items.

### US-MDM-02 · Configure tax rules
**As a** Tenant Administrator, **I want** to configure tax codes, effective-dated versions, categories and determination rules, **so that** tax is calculated by configuration rather than hard-coded formulas.
- **Objective:** BR-TAX-01…05 · **Preconditions:** — · **Related FR:** FR-MDM-05, FR-FIN-14
- **AC1 [P]** Given code PPN-DPP-NL with version {STANDARD, 12%, 11/12, from 2025-01-01}, mapped to category "general goods / domestic sale / PKP business / PKP seller", When an invoice line of net 12,000,000 is calculated, Then DPP = 11,000,000 and tax = 1,320,000.
- **AC2 [P]** Given category "exempt goods" mapped to EXEMPT, When calculated, Then tax = 0 and the facility reason is recorded; the 12% × 11/12 rule is not applied.
- **AC3 [N]** Given version v1 is used by a posted invoice, When TA edits its rate, Then `TAX_VERSION_IMMUTABLE`; only `effective_to` can be set.
- **AC4 [N]** Given a new version overlapping v1's period, When saved, Then `TAX_VERSION_OVERLAP`.
- **AC5 [E]** Given factor entered as 11/12, When stored, Then it is kept as exact numerator 11 / denominator 12 (no decimal approximation).
- **AC6 [A]** Given a Finance Staff, When editing tax configuration, Then denied; FIN may override a determined code on a draft line (`tax.override`) with audit.

### US-MDM-03 · Maintain price lists
**As a** Company Manager, **I want** price lists with validity and customer assignment, **so that** sales prices are applied consistently by the server.
- **Objective:** BR-SAL-02/03 · **Preconditions:** company exists · **Related FR:** FR-MDM-04, FR-CUS-04
- **AC1 [P]** Given list "RETAIL" valid Dec 2026 assigned to customer group Retail, When SAL orders for a Retail customer on 10 Dec, Then RETAIL prices apply.
- **AC2 [N]** Given two versions of "RETAIL" with overlapping validity, When saved, Then `VALIDATION_FAILED`.
- **AC3 [E]** Given an SO confirmed at 100,000, When the list price changes to 110,000, Then the SO stays at 100,000.
- **AC4 [A]** Given a Sales Staff, When editing a price list, Then denied (view allowed).

### US-MDM-04 · Maintain payment terms and reason codes
**As a** Tenant Administrator, **I want** payment terms and reason codes, **so that** due dates and corrections are standardized and auditable.
- **Objective:** reference data · **Preconditions:** — · **Related FR:** FR-MDM-06, FR-MDM-07
- **AC1 [P]** Given term NET30, When an invoice dated 1 Dec 2026 posts, Then due date is 31 Dec 2026.
- **AC2 [N]** Given an adjustment without reason code, When submitted, Then `VALIDATION_FAILED`.
- **AC3 [E]** Given NET30 is referenced by open invoices, When deactivated, Then `DEACTIVATION_BLOCKED`.
- **AC4 [A]** Given a Purchasing Staff, When editing reason codes, Then denied.

### US-MDM-05 · Import master data by CSV
**As a** Purchasing Staff, **I want** to import items and suppliers from CSV with a dry run, **so that** onboarding large catalogs is fast and safe.
- **Objective:** onboarding efficiency · **Preconditions:** template used · **Related FR:** FR-MDM-08
- **AC1 [P]** Given a valid 5,000-row item file, When dry run then commit, Then all items are created and a summary audit record exists.
- **AC2 [N]** Given row 37 has an unknown UoM, When dry run, Then the report lists row 37 / column UoM; and When commit, Then `IMPORT_VALIDATION_FAILED` and nothing is created.
- **AC3 [E]** Given the requester loses `masterdata.import` before the job executes, When the job runs, Then it fails safely without changes (SY-03).
- **AC4 [A]** Given a Sales Staff, When uploading an item import, Then denied.

---

## 3. Inventory Management

### US-INV-01 · Post opening stock
**As a** Finance Staff, **I want** to post opening stock with entered unit costs, **so that** inventory quantity and value start correctly.
- **Objective:** initial valuation · **Preconditions:** no prior postings for item × warehouse · **Related FR:** FR-INV-06, FR-MDM-08
- **AC1 [P]** Given 10 PCS of X at 100,000 for WH-JKT dated today, When posted, Then Q = 10, V = 1,000,000, AVG = 100,000.
- **AC2 [N]** Given opening stock already posted for X in WH-JKT, When a second is posted, Then `OPENING_STOCK_EXISTS`.
- **AC3 [E]** Given a document date of tomorrow, When posted, Then `FUTURE_DATED_STOCK_DOCUMENT` (BR-INV-11).
- **AC4 [A]** Given a Warehouse Staff, When posting opening stock, Then denied (cost is CONFIDENTIAL); WH may prepare the import file.

### US-INV-02 · Issue stock for internal use
**As a** Warehouse Staff, **I want** to issue stock with a reason, **so that** consumption is recorded and valued at moving average.
- **Objective:** BR-INV-01, VAL-04 · **Preconditions:** item X available 12 at AVG 115,000 · **Related FR:** FR-INV-03
- **AC1 [P]** Given an issue of 5 X (value 575,000 ≤ 1 jt → auto-approved), When posted, Then Q decreases by 5, V by 575,000 and AVG stays 115,000.
- **AC2 [P]** Given an issue of 10 X (1,150,000 > 1 jt), When submitted, Then it waits for CM approval and posts only after approval.
- **AC3 [N]** Given available 12, When issuing 13, Then `INSUFFICIENT_AVAILABLE_STOCK`.
- **AC4 [E]** Given X is frozen by an active opname in WH-JKT, When issuing from WH-JKT, Then `OPNAME_FREEZE_ACTIVE` naming the opname.
- **AC5 [A]** Given the issuer also holds CM, When approving their own issue, Then `SOD_VIOLATION`.

### US-INV-03 · Adjust stock with approval
**As a** Warehouse Staff, **I want** to submit positive and negative adjustments with reasons, **so that** discrepancies are corrected without editing history.
- **Objective:** BR-INV-02 · **Preconditions:** — · **Related FR:** FR-INV-04, FR-MDM-07
- **AC1 [P]** Given +2 X when Q = 10 and AVG 115,000, When approved and posted, Then V += 230,000 and AVG unchanged.
- **AC2 [P]** Given +3 Y when Q = 0 and last known AVG 50,000, When posted, Then unit cost 50,000 is used.
- **AC3 [N]** Given +3 Z with no cost history and no entered cost, When posted, Then `COST_REQUIRED`.
- **AC4 [E]** Given an adjustment worth 30 jt, When submitted, Then approvals CM then FIN are required, by two different people.
- **AC5 [A]** Given a user without `inventory.cost.enter`, When entering a unit cost, Then the field is unavailable and a submitted cost is rejected (`FORBIDDEN`).

### US-INV-04 · Reject unsafe back-dated stock postings
**As a** Warehouse Staff, **I want** the system to reject a back-dated stock posting that would precede later movements of the same item anywhere in my company, **so that** costs already used are never silently changed.
- **Objective:** R-03, VAL-05b/c, BR-INV-12 · **Preconditions:** X has a shipment from **WH-SBY** dated 14 Dec 2026 (SHP-2026-000981) · **Related FR:** FR-INV-07, FR-INV-01, FR-WHS-01
- **AC1 [N]** Given WH (scoped to WH-JKT only) posts a receipt of X into **WH-JKT** dated 10 Dec 2026, When posting, Then `VALUATION_SEQUENCE_VIOLATION` with message naming item X, latest date 14 Dec 2026, source SHP-2026-000981 and earliest acceptable date 14 Dec 2026, even though the blocking movement is in another warehouse.
- **AC2 [P]** Given the same receipt dated 14 Dec 2026 (same date as latest), When posting, Then it succeeds and is sequenced after SHP-2026-000981.
- **AC3 [N]** Given a receipt dated tomorrow, When posting, Then `FUTURE_DATED_STOCK_DOCUMENT`.
- **AC4 [E]** Given a document with items X (blocked) and Y (not blocked), When posting, Then the whole document is rejected and lists only X as blocking; nothing is posted.
- **AC5 [E]** Given the draft form, When the user picks 10 Dec, Then a pre-validation warning appears before submission; the binding check still runs at posting.
- **AC6 [E]** Given the lock date is 30 Nov, When posting dated 25 Nov, Then `PERIOD_LOCKED` is returned first (check order VAL-05e).
- **AC7 [A]** Given the error message shown to a WH-JKT-only user, When the blocking document belongs to WH-SBY, Then the message shows only the item, the latest date and the document number (required by R-03). It reveals no cost, value or other content, and opening that document still returns `NOT_FOUND` for this user.

### US-INV-05 · Concurrent stock operations keep integrity
**As a** Company Manager, **I want** concurrent postings on the same item never to oversell or double-reserve, **so that** stock figures stay trustworthy under load.
- **Objective:** BR-INV-07, NFR-REL-01 · **Preconditions:** X available 1 in WH-JKT · **Related FR:** FR-INV-10, FR-INV-02, FR-SAL-04
- **AC1 [P]** Given two issues of 1 X submitted at the same instant, When both post, Then exactly one succeeds and the other gets `INSUFFICIENT_AVAILABLE_STOCK` or `CONCURRENT_UPDATE`; on-hand is 0, never −1.
- **AC2 [N]** Given an SO confirmation and an issue race for the last unit, When both execute, Then reserved + issued ≤ 1.
- **AC3 [E]** Given a stale form version, When saving, Then `STALE_VERSION` and no change.
- **AC4 [E]** Given the integrity job runs after a 1,000-operation concurrent test, When it replays, Then quantity and valuation chains reconcile (VAL-15).
- **AC5 [A]** Given a user retries with the same idempotency key, When the original succeeded, Then the original result is returned and no second movement exists.

### US-INV-06 · View valuation card and cost trace
**As a** Company Manager, **I want** to see how each inventory cost was calculated, **so that** I can explain stock value and margins.
- **Objective:** VAL-13/14 · **Preconditions:** `view_cost` · **Related FR:** FR-INV-08, FR-INV-07
- **AC1 [P]** Given the PRD §9A worked example steps 1–6, When CM opens the valuation card of X, Then rows show Q/V/AVG before and after, unit cost, cost source and links to source documents, matching the example exactly.
- **AC2 [P]** Given a reversed receipt, When viewing, Then both the original and the reversal appear.
- **AC3 [E]** Given a rounding residual when Q reached 0, When viewing that row, Then the residual is displayed.
- **AC4 [N]** Given an attempt to edit a movement through any screen, When attempted, Then no edit action exists.
- **AC5 [A]** Given a Warehouse Staff, When opening the stock card, Then quantities show and cost/value columns are absent; the valuation card is not accessible.

### US-INV-07 · Perform a stock opname
**As a** Warehouse Staff, **I want** to plan, freeze, count and submit variances, **so that** physical and system stock agree.
- **Objective:** INV-05, WHS-08 · **Preconditions:** no open count in WH-JKT · **Related FR:** FR-INV-05, FR-WHS-08, FR-INV-04
- **AC1 [P]** Given a blind count of bins A-01…A-10, When counted 48 vs system 50 for X and approved, Then an adjustment −2 posts dated the approval/posting date at the AVG current then, the count date is retained on the document, and the freeze lifts.
- **AC2 [N]** Given the freeze is active, When a shipment from bin A-03 is posted, Then `OPNAME_FREEZE_ACTIVE`.
- **AC3 [E]** Given a line left uncounted, When submitting, Then the user must mark it "not counted" or enter zero explicitly.
- **AC4 [E]** Given the count is cancelled, When cancelled, Then no adjustment posts and freeze lifts.
- **AC6 [E]** Given a two-day count where WH-SBY posts a shipment of X dated day 2, When the WH-JKT variance for X is approved on day 2, Then it posts without `VALUATION_SEQUENCE_VIOLATION` (dated posting date).
- **AC5 [A]** Given the counter (WH) tries to approve the variance, When approving, Then denied (no `inventory.opname.approve`).

### US-INV-08 · Monitor items below reorder level
**As a** Purchasing Staff, **I want** a list of items below their reorder level, **so that** I raise purchase requests on time.
- **Objective:** INV-09 · **Preconditions:** reorder levels set · **Related FR:** FR-INV-09
- **AC1 [P]** Given X available 3, open PO 0, level 5, When opening the report, Then X shows status BELOW_REORDER.
- **AC2 [N]** Given X available 3 and open PO 4, When opening the report, Then X is not listed.
- **AC3 [E]** Given level 0, When computed, Then X never appears.
- **AC4 [A]** Given SAL without `inventory.reorder.manage`, When editing levels, Then denied (report visible).

### US-INV-09 · Reverse a stock document safely
**As a** Company Manager, **I want** to reverse a wrongly posted stock document with its original cost, **so that** corrections never change historical cost.
- **Objective:** VAL-08…11 · **Preconditions:** posted documents per §9A example · **Related FR:** FR-INV-07, FR-WHS-01, FR-WHS-05
- **AC1 [P]** Given shipment SO-1 (−8 at 115,000) and no later restrictions, When reversed, Then +8 at 115,000 posts dated the reversal date, linked to the original; AVG recalculated.
- **AC2 [N]** Given receipt PO-1 followed by outgoing shipment SO-1, When reversing PO-1, Then `REVERSAL_NOT_SAFE`; the message suggests a purchase return or adjustment.
- **AC3 [E]** Given a receipt whose stock is still on hand but whose date precedes a later movement, When reversing, Then the reversal is dated today, passes the sequence guard and uses original cost.
- **AC4 [E]** Given the reversal date falls in a locked period, When reversing, Then `PERIOD_LOCKED`.
- **AC5 [A]** Given a Warehouse Staff, When reversing, Then denied (`inventory.reversal.post` held by CM/FIN only).

---

## 4. Warehouse Management

### US-WHS-01 · Receive goods partially
**As a** Warehouse Staff, **I want** to receive part of a PO into bins, **so that** stock is available as soon as goods arrive.
- **Objective:** WHS-01, PUR-05 · **Preconditions:** PO-1 APPROVED for 10 X at 100,000 · **Related FR:** FR-WHS-01, FR-PUR-05
- **AC1 [P]** Given receipt of 6 X into bin A-01, When posted, Then +6 at 100,000, PO-1 PARTIALLY_RECEIVED, received-not-invoiced 600,000.
- **AC2 [P]** Given a second receipt of 4, When posted, Then PO-1 RECEIVED.
- **AC3 [N]** Given tolerance 0% and 10 already received, When receiving 1 more, Then `OVER_RECEIPT` showing ordered 10, received 10, attempted 1.
- **AC4 [E]** Given two users post receipts of 6 and 6 concurrently on a 10-unit line, When both execute, Then one fails with `OVER_RECEIPT`.
- **AC5 [A]** Given a WH scoped to WH-SBY, When receiving into WH-JKT, Then `NOT_FOUND`.

### US-WHS-02 · Transfer stock between warehouses
**As a** Warehouse Staff, **I want** to dispatch and receive transfers with in-transit tracking, **so that** stock location is always known.
- **Objective:** BR-INV-06/08 · **Preconditions:** X 12 in WH-JKT · **Related FR:** FR-WHS-02
- **AC1 [P]** Given dispatch of 5 X WH-JKT → WH-SBY, When posted, Then WH-JKT −5, in-transit +5, company V and AVG unchanged.
- **AC2 [P]** Given receipt of 5 at WH-SBY, When posted, Then in-transit −5, WH-SBY +5, status RECEIVED.
- **AC3 [E]** Given only 4 arrive and the transfer is closed, When the loss adjustment is approved, Then −1 is removed from in-transit at the dispatch unit cost.
- **AC4 [N]** Given destination is a warehouse of Company B, When creating, Then `CROSS_COMPANY_REFERENCE`.
- **AC5 [A]** Given a WH scoped to WH-SBY only, When dispatching from WH-JKT, Then `NOT_FOUND`; they can receive at WH-SBY.

### US-WHS-03 · Pick, pack and ship
**As a** Warehouse Staff, **I want** to pick reserved items, pack and post shipments, **so that** customers receive goods and stock decreases only when shipped.
- **Objective:** WHS-03…05, BR-INV-05 · **Preconditions:** SO-1 CONFIRMED with 8 X reserved · **Related FR:** FR-WHS-03, FR-WHS-04, FR-WHS-05, FR-SAL-08
- **AC1 [P]** Given a pick list for 8 X with bin suggestions, When 8 are picked, packed and shipped, Then on-hand −8, reserved −8, COGS = 8 × AVG stored, SO SHIPPED.
- **AC2 [P]** Given only 5 shipped, When posted, Then SO PARTIALLY_SHIPPED and 3 remain reserved.
- **AC3 [N]** Given the reservation was released by cancellation, When shipping, Then `RESERVATION_RELEASED`.
- **AC4 [E]** Given packing completed, When checking balances, Then packing changed nothing.
- **AC5 [A]** Given a Sales Staff, When posting a shipment, Then denied.

### US-WHS-04 · Move stock between bins
**As a** Warehouse Staff, **I want** to move stock from bin to bin, **so that** physical locations stay accurate.
- **Objective:** BR-INV-10 · **Preconditions:** WH-JKT uses bins · **Related FR:** FR-WHS-06
- **AC1 [P]** Given 5 X in A-01, When moving 5 to B-02, Then bin balances change; warehouse qty, V and AVG are unchanged.
- **AC2 [N]** Given from = to, When posting, Then `VALIDATION_FAILED`.
- **AC3 [E]** Given a later-dated movement exists for X elsewhere in the company, When posting a back-dated bin move, Then `VALUATION_SEQUENCE_VIOLATION`.
- **AC4 [A]** Given a PUR, When posting a bin move, Then denied.

### US-WHS-05 · Work from a handheld
**As a** Warehouse Staff, **I want** handheld screens with barcode scanning, **so that** I can receive, pick and count on the floor.
- **Objective:** C-07, A-07 · **Preconditions:** device width ≥ 360 px; keyboard-wedge scanner · **Related FR:** FR-WHS-07, FR-MDM-09
- **AC1 [P]** Given a scan of the BOX barcode on the receive screen, When scanned, Then a line for X in BOX is added with qty 1.
- **AC2 [N]** Given an unknown barcode, When scanned, Then an inline error appears without losing entered lines.
- **AC3 [E]** Given connectivity drops, When submitting, Then a clear failure message appears and no partial posting occurs (no offline mode).
- **AC4 [A]** Given the same user on handheld, When posting, Then the same permission checks as desktop apply.

---

## 5. Supplier Management

### US-SUP-01 · Create a supplier
**As a** Purchasing Staff, **I want** to register suppliers with tax identity and terms, **so that** purchasing documents use valid counterparties.
- **Objective:** SUP-01/02 · **Preconditions:** — · **Related FR:** FR-SUP-01, FR-SUP-02
- **AC1 [P]** Given a PKP business supplier with 16-digit NPWP, enabled for Company A with NET30, When saved, Then it is selectable on Company A POs.
- **AC2 [N]** Given an individual supplier with an invalid NIK length, When saved, Then `IDENTIFIER_FORMAT_INVALID`.
- **AC3 [E]** Given the supplier has open POs in Company A, When disabling it for Company A, Then `DEACTIVATION_BLOCKED`.
- **AC4 [A]** Given a Warehouse Staff, When creating a supplier, Then denied.

### US-SUP-02 · Put a supplier on hold
**As a** Finance Staff, **I want** to put a supplier on hold, **so that** no new commitments or payments are made while an issue is resolved.
- **Objective:** SUP-03 · **Preconditions:** supplier ACTIVE · **Related FR:** FR-SUP-03
- **AC1 [P]** Given status ON_HOLD with reason, When PUR submits a new PO, Then `SUPPLIER_ON_HOLD`.
- **AC2 [N]** Given ON_HOLD, When FIN posts a payment, Then `SUPPLIER_ON_HOLD`.
- **AC3 [E]** Given an already approved PO, When goods arrive, Then the receipt can be posted and the receipt is audited (A-22, approved).
- **AC4 [A]** Given a Sales Staff, When changing supplier status, Then denied.

### US-SUP-03 · Change supplier bank details safely
**As a** Finance Staff, **I want** bank-detail changes confirmed by a second person, **so that** payment fraud through altered accounts is prevented.
- **Objective:** SUP-05, A-12 · **Preconditions:** — · **Related FR:** FR-SUP-05
- **AC1 [P]** Given FIN-1 proposes a new account, When FIN-2 confirms, Then payments use the new account and the audit shows masked values.
- **AC2 [N]** Given FIN-1 tries to confirm their own proposal, When confirming, Then `SOD_VIOLATION`.
- **AC3 [E]** Given a proposal is pending, When a payment is posted, Then the previously confirmed account is used.
- **AC4 [A]** Given a CM without `restricted_data.reveal`, When viewing, Then the account number is masked.

### US-SUP-04 · Review supplier statement
**As a** Finance Staff, **I want** a supplier statement with aging, **so that** I know what we owe and when.
- **Objective:** SUP-04 · **Preconditions:** posted AP documents · **Related FR:** FR-SUP-04
- **AC1 [P]** Given invoices, debit notes, payments and a refund received, When viewing, Then the closing balance equals AP open items.
- **AC2 [N]** Given a date range with no activity, When viewing, Then the opening balance equals the closing balance and the "no activity" state shows.
- **AC3 [E]** Given a reversed payment, When viewing, Then both payment and reversal appear.
- **AC4 [A]** Given a Purchasing Staff without `finance.view`, When opening the statement, Then denied.

---

## 6. Purchasing Management

### US-PUR-01 · Raise a purchase request
**As a** Warehouse Staff, **I want** to request items with justification, **so that** purchasing is triggered with proper approval.
- **Objective:** PUR-01 · **Preconditions:** — · **Related FR:** FR-PUR-01
- **AC1 [P]** Given a PR for 20 X needed by 20 Dec, When submitted, Then it awaits CM approval and CM's approval sets APPROVED.
- **AC2 [N]** Given needed-by before document date, When submitting, Then `VALIDATION_FAILED`.
- **AC3 [E]** Given the PR is withdrawn while pending, When withdrawn, Then it returns to DRAFT with history kept.
- **AC4 [A]** Given the requester also holds CM, When approving own PR, Then `SOD_VIOLATION`.

### US-PUR-02 · Convert requests to a purchase order
**As a** Purchasing Staff, **I want** to combine approved PR lines into a PO, **so that** ordering is efficient and traceable.
- **Objective:** PUR-02 · **Preconditions:** PR-1 (10 X) and PR-2 (5 X) APPROVED · **Related FR:** FR-PUR-02
- **AC1 [P]** Given both PR lines converted into one PO line of 15 X, When the PO is submitted, Then both PRs become ORDERED.
- **AC2 [N]** Given PO qty 20 against PR remaining 15, When submitted, Then `VALIDATION_FAILED`.
- **AC3 [E]** Given the PO is cancelled, When cancelled, Then PR ordered qty reverts.
- **AC4 [A]** Given a CM without `purchase_order.create`, When converting, Then denied.

### US-PUR-03 · Approve a purchase order through tiers
**As a** Purchasing Staff, **I want** POs routed to the right approvers by amount, **so that** spending follows policy.
- **Objective:** BR-APR-01…05, D-06 · **Preconditions:** seed matrix · **Related FR:** FR-PUR-03, FR-IAM-08, FR-NOTIF-02
- **AC1 [P]** Given a PO of 150 jt, When submitted, Then approvals CM → FIN → TO are required in sequence; after TO approves, status APPROVED.
- **AC2 [N]** Given FIN rejects at level 2, When rejected with reason, Then status REJECTED and the requester is notified.
- **AC3 [E]** Given the same person holds CM and FIN roles, When they approve level 1, Then they cannot approve level 2 (`SOD_VIOLATION`).
- **AC4 [E]** Given the CM loses their role before deciding, When approving, Then `APPROVAL_NOT_AUTHORIZED`.
- **AC5 [A]** Given a CM of branch SBY, When approving a PO of branch HO, Then `NOT_FOUND`.

### US-PUR-04 · Revise an approved purchase order
**As a** Purchasing Staff, **I want** to revise an approved PO, **so that** changes are controlled and re-approved when needed.
- **Objective:** PUR-04, A-13 · **Preconditions:** PO APPROVED 9 jt, 2 units received · **Related FR:** FR-PUR-04
- **AC1 [P]** Given a price change raising the total to 12 jt, When revised, Then revision 2 requires tier-2 re-approval.
- **AC2 [N]** Given new qty 1 below received 2, When revising, Then `VALIDATION_FAILED`.
- **AC3 [E]** Given a change that keeps the tier, When revised, Then no re-approval and revision diff is shown.
- **AC4 [A]** Given a WH, When revising, Then denied.

### US-PUR-05 · Short-close a purchase order
**As a** Purchasing Staff, **I want** to close remaining PO quantity, **so that** open commitments reflect reality.
- **Objective:** PUR-06 · **Preconditions:** PO 10 ordered, 6 received · **Related FR:** FR-PUR-06
- **AC1 [P]** Given short-close with reason, When confirmed, Then PO CLOSED with 4 closed.
- **AC2 [N]** Given no reason, When confirming, Then `VALIDATION_FAILED`.
- **AC3 [E]** Given a later receipt against the closed line, When posting, Then `INVALID_STATUS_TRANSITION`.
- **AC4 [A]** Given a SAL, When short-closing, Then denied.

### US-PUR-06 · Register a supplier invoice with matching
**As a** Finance Staff, **I want** to register supplier invoices matched to receipts, **so that** we only owe what was received at agreed prices.
- **Objective:** PUR-07, R-04 · **Preconditions:** PO-1 10 X at 100,000 fully received · **Related FR:** FR-PUR-07, FR-FIN-14
- **AC1 [P]** Given an invoice for 10 X at 100,000 with PPN-DPP-NL, When posted, Then AP increases by the invoice total and a tax snapshot is stored.
- **AC2 [N]** Given an invoice for 11 X, When submitted, Then `INVOICE_MISMATCH` and approval by CM is required for override.
- **AC3 [E]** Given an invoice at 105,000, When posted after override, Then PPV = 50,000 is reported and inventory value is **not** changed.
- **AC4 [E]** Given the same supplier invoice number already posted, When registering, Then `PROBABLE_DUPLICATE`.
- **AC5 [A]** Given a PUR, When posting a supplier invoice, Then denied.

### US-PUR-07 · Return goods to a supplier
**As a** Purchasing Staff, **I want** to return received goods and obtain a debit note, **so that** stock and payables are corrected.
- **Objective:** PUR-08, R-05 · **Preconditions:** PRD §9A example through step 5 (Q 14, AVG 115,000) · **Related FR:** FR-PUR-08, FR-FIN-07
- **AC1 [P]** Given a return of 4 X received on PO-2 (130,000), When approved and shipped, Then Q 10, V −460,000 (4 × AVG), a debit note draft of 520,000 is generated and variance 60,000 recorded.
- **AC2 [N]** Given return qty 15 > received, When submitting, Then `VALIDATION_FAILED`.
- **AC3 [E]** Given the debit note is posted, When applied to the supplier invoice, Then AP decreases by 520,000 and the return becomes COMPLETED.
- **AC4 [A]** Given a PUR, When posting the outbound shipment of the return, Then denied (`purchase_return.ship` is WH).

### US-PUR-08 · Monitor purchasing
**As a** Purchasing Staff, **I want** open PO, received-not-invoiced and variance reports, **so that** I can follow up suppliers and pricing.
- **Objective:** PUR-09 · **Preconditions:** — · **Related FR:** FR-PUR-09
- **AC1 [P]** Given a receipt of 600,000 not yet invoiced, When viewing RNI, Then 600,000 shows; after invoice posts, it clears.
- **AC2 [N]** Given a filter for a branch outside scope, When applied, Then results are empty.
- **AC3 [E]** Given a PO short-closed, When viewing open PO, Then it is excluded.
- **AC4 [A]** Given PUR without `view_cost`, When viewing the purchase return variance (cost-based), Then the cost columns are absent.

---

## 7. Sales Management

### US-SAL-01 · Create a sales order with server pricing
**As a** Sales Staff, **I want** prices, discounts and tax calculated by the system, **so that** orders are priced correctly and cannot be manipulated.
- **Objective:** BR-SAL-02/03 · **Preconditions:** customer ACTIVE with price list RETAIL · **Related FR:** FR-SAL-01, FR-SAL-02
- **AC1 [P]** Given 10 X at RETAIL 150,000 and 3% discount, When confirmed, Then line net, tax and totals are server-computed and snapshotted.
- **AC2 [N]** Given a tampered request sending unit price 1,000, When submitted, Then the server ignores it and uses 150,000.
- **AC3 [E]** Given the price list changed between draft and confirmation, When confirming, Then the user sees recomputed values and must re-confirm.
- **AC4 [E]** Given an item without any applicable price, When adding the line, Then `VALIDATION_FAILED` ("no price").
- **AC5 [A]** Given a SAL of branch SBY, When creating an SO for branch HO, Then `NOT_FOUND` for the branch.

### US-SAL-02 · Approve discount and credit exceptions
**As a** Company Manager, **I want** orders exceeding discount limits or credit limits routed to me, **so that** margin and credit risk are controlled.
- **Objective:** SAL-03, CUS-02 · **Preconditions:** SAL discount limit 5%; customer limit 50 jt, exposure 45 jt, mode WARN · **Related FR:** FR-SAL-03, FR-CUS-02
- **AC1 [P]** Given a line with 8% discount, When submitted, Then PENDING_APPROVAL to CM; CM approval confirms the SO.
- **AC2 [P]** Given an SO of 10 jt (exposure would be 55 jt) in WARN mode, When submitted, Then approval required with a credit warning shown.
- **AC3 [N]** Given BLOCK mode, When submitting the same SO, Then `CREDIT_LIMIT_EXCEEDED`.
- **AC4 [E]** Given no credit limit set, When submitting, Then no credit check is applied.
- **AC5 [A]** Given SAL tries to approve the exception, When approving, Then denied.

### US-SAL-03 · Reserve stock and backorder shortfalls
**As a** Sales Staff, **I want** stock reserved on confirmation and shortfalls backordered, **so that** promised goods are protected and gaps are visible.
- **Objective:** D-12, BR-SAL-04 · **Preconditions:** X available 6 in WH-JKT · **Related FR:** FR-SAL-04
- **AC1 [P]** Given an SO of 10 X, When confirmed, Then 6 reserved, 4 backordered, line BACKORDERED, available 0.
- **AC2 [N]** Given a service line, When confirmed, Then no reservation is created.
- **AC3 [E]** Given two SOs confirming for the last 6 units concurrently, When both complete, Then total reserved is 6 and the rest is backordered.
- **AC4 [A]** Given a WH, When confirming an SO, Then denied.

### US-SAL-04 · Allocate backorders when stock arrives
**As a** Sales Staff, **I want** to be notified and reserve backorders when stock arrives, **so that** customers are served in a fair order.
- **Objective:** SAL-05 · **Preconditions:** SO-A (older) and SO-B backordered for X · **Related FR:** FR-SAL-05, FR-NOTIF-05
- **AC1 [P]** Given a receipt of 5 X, When posted, Then SO owners are notified and allocation suggests SO-A first.
- **AC2 [N]** Given allocation of 6 when available is 5, When submitted, Then `INSUFFICIENT_AVAILABLE_STOCK`.
- **AC3 [E]** Given no user action, When stock arrives, Then nothing is reserved automatically.
- **AC4 [A]** Given a PUR, When allocating, Then denied.

### US-SAL-05 · Cancel a sales order
**As a** Sales Staff, **I want** cancelling an order to release its reservations, **so that** stock becomes available to other customers immediately.
- **Objective:** BR-SAL-05 · **Preconditions:** SO 10 X: 6 shipped, 4 reserved · **Related FR:** FR-SAL-06
- **AC1 [P]** Given cancel remaining with reason, When confirmed, Then 4 reserved are released, shipped 6 unaffected.
- **AC2 [N]** Given a fully shipped SO, When cancelling, Then `INVALID_STATUS_TRANSITION`.
- **AC3 [E]** Given a pick in progress for the reserved 4, When cancelling, Then cancellation requires the pick to be cancelled first, and the message states this.
- **AC4 [A]** Given a SAL of another branch, When cancelling, Then `NOT_FOUND`.

### US-SAL-06 · Optional reservation expiry
**As a** Tenant Administrator, **I want** to optionally expire old reservations, **so that** stock is not blocked indefinitely by inactive orders.
- **Objective:** D-12 · **Preconditions:** setting off by default · **Related FR:** FR-SAL-07, FR-NOTIF-04
- **AC1 [P]** Given expiry 72 h enabled, When a reservation is 73 h old and unpicked, Then the worker releases it, the line becomes backordered and the SO owner is notified.
- **AC2 [N]** Given expiry disabled (default), When 30 days pass, Then reservations remain.
- **AC3 [E]** Given picking in progress, When expiry runs, Then the picked portion is not released.
- **AC4 [A]** Given a SAL, When enabling expiry, Then denied; and the expiry is audited under the service identity.

### US-SAL-07 · Process a sales return with credit note
**As a** Sales Staff, **I want** to authorize returns that restock at original cost and generate a credit note, **so that** stock, value and receivables are corrected.
- **Objective:** SAL-09, §9A · **Preconditions:** SO-1 shipped 8 X at COGS 115,000 and invoiced · **Related FR:** FR-SAL-09, FR-FIN-06
- **AC1 [P]** Given a return of 2 X approved and received into a sellable bin, When posted, Then +2 at 115,000 (original shipment cost) and a credit note draft referencing the invoice is generated.
- **AC2 [P]** Given the return is received into a non-sellable bin, When posted, Then value is added but the stock is not available for orders.
- **AC3 [N]** Given return qty 9 > shipped 8, When submitting, Then `VALIDATION_FAILED`.
- **AC4 [E]** Given a return without shipment reference, When submitted by SAL, Then denied; CM with `sales_return.unreferenced` may submit and it values at AVG.
- **AC5 [A]** Given SAL tries to receive the goods, When posting receipt, Then denied (`sales_return.receive` is WH).

---

## 8. Customer Management

### US-CUS-01 · Create a customer
**As a** Sales Staff, **I want** to register customers with tax identity, addresses and terms, **so that** orders and invoices are correct.
- **Objective:** CUS-01 · **Preconditions:** — · **Related FR:** FR-CUS-01
- **AC1 [P]** Given a PKP business customer with NPWP and shipping address, When saved and enabled for Company A, Then it is selectable on SOs.
- **AC2 [N]** Given an individual customer with malformed NIK, When saved, Then `IDENTIFIER_FORMAT_INVALID`.
- **AC3 [E]** Given an individual customer, When viewing in audit history, Then NIK is masked.
- **AC4 [A]** Given a WH, When creating a customer, Then denied.

### US-CUS-02 · Review customer statement and aging
**As a** Finance Staff, **I want** statements and aging per customer, **so that** I can collect overdue receivables.
- **Objective:** CUS-03 · **Preconditions:** posted AR documents · **Related FR:** FR-CUS-03, FR-L10N-04
- **AC1 [P]** Given invoices, credit notes, payments and a refund, When viewing, Then closing balance equals AR open items and aging buckets sum to it.
- **AC2 [N]** Given an as-of date before the first invoice, When viewing, Then balance is zero.
- **AC3 [E]** Given an invoice due 23:59 WIB yesterday, When aging is computed today at 00:10 WIB, Then it is in the 1–30 bucket (company timezone).
- **AC4 [A]** Given a SAL without `finance.view`, When opening aging, Then denied.

---

## 9. Basic Finance Operations

### US-FIN-01 · Issue a sales invoice from shipments
**As a** Finance Staff, **I want** to invoice shipped quantities with snapshotted tax, **so that** customers are billed only for what was delivered.
- **Objective:** D-09, BR-TAX-10 · **Preconditions:** SO-1: 8 X shipped, not invoiced · **Related FR:** FR-FIN-01, FR-FIN-14
- **AC1 [P]** Given an invoice of 8 X dated today, When posted, Then it gets number INV-2026-xxxxxx at posting, AR increases, and lines store tax code, version, method, rate, factor, DPP and tax amount plus seller/buyer tax identity.
- **AC2 [N]** Given an invoice of 9 X, When posting, Then `INVOICE_QTY_EXCEEDS_SHIPPED`.
- **AC3 [N]** Given the company is not PKP, When a VAT code is applied, Then `VAT_NOT_ALLOWED_NON_PKP`.
- **AC4 [E]** Given a tax version change effective tomorrow, When viewing the posted invoice next week, Then amounts are unchanged.
- **AC5 [A]** Given a SAL, When posting an invoice, Then denied.

### US-FIN-02 · Record and allocate a customer payment
**As a** Finance Staff, **I want** to allocate one payment across several invoices with partial amounts, **so that** outstanding balances are accurate and traceable.
- **Objective:** BR-FIN-01/02 · **Preconditions:** INV-A 10 jt (due earlier), INV-B 8 jt · **Related FR:** FR-FIN-02
- **AC1 [P]** Given a payment of 15 jt, When posted with suggested allocation, Then INV-A PAID, INV-B PARTIALLY_PAID with 3 jt open.
- **AC2 [P]** Given a payment of 20 jt, When posted, Then 2 jt remains as customer credit visible in unapplied credits.
- **AC3 [N]** Given allocation of 11 jt to INV-A, When posting, Then `ALLOCATION_EXCEEDS_BALANCE`.
- **AC4 [E]** Given the payment date is in a locked period, When posting, Then `PERIOD_LOCKED`.
- **AC5 [A]** Given FIN without `payment.post` in Company B, When posting a Company B payment, Then `NOT_FOUND`.

### US-FIN-03 · Pay a supplier with approval
**As a** Finance Staff, **I want** supplier payments approved by tier before posting, **so that** cash out is controlled.
- **Objective:** FIN-03 · **Preconditions:** supplier invoice 60 jt posted; seed matrix · **Related FR:** FR-FIN-03
- **AC1 [P]** Given a payment of 60 jt, When submitted, Then CM then TO approve, and FIN posts; AP open item closes.
- **AC2 [N]** Given the supplier is ON_HOLD, When posting, Then `SUPPLIER_ON_HOLD`.
- **AC3 [E]** Given a payment of 70 jt against 60 jt of invoices, When posted, Then 10 jt remains as supplier advance (supplier credit).
- **AC4 [A]** Given the payment creator holds CM, When approving level 1, Then `SOD_VIOLATION`.

### US-FIN-04 · Prevent duplicate payments
**As a** Finance Staff, **I want** duplicates blocked or explicitly confirmed by someone else, **so that** we never pay twice by mistake.
- **Objective:** BR-FIN-03 · **Preconditions:** payment P1 posted: supplier S, ref "TRF-881", 5 jt, 10 Dec · **Related FR:** FR-FIN-04
- **AC1 [P]** Given a double-click on post, When two requests arrive with the same idempotency key, Then exactly one payment exists.
- **AC2 [N]** Given a new payment with same supplier, reference, amount and date, When posting, Then `PROBABLE_DUPLICATE` references P1.
- **AC3 [E]** Given a genuinely separate payment, When a CM confirms with reason, Then it posts and the confirmation is audited.
- **AC4 [A]** Given the creator tries to confirm their own probable duplicate, When confirming, Then `SOD_VIOLATION`.

### US-FIN-05 · Reverse a payment or undo an allocation
**As a** Finance Staff, **I want** to correct payments only by reversal or re-allocation, **so that** corrections stay auditable.
- **Objective:** BR-FIN-04 · **Preconditions:** payment 15 jt allocated to INV-A and INV-B · **Related FR:** FR-FIN-05
- **AC1 [P]** Given reversal with reason, When posted, Then status REVERSED, allocations removed, INV-A and INV-B regain open balances, both documents visible.
- **AC2 [P]** Given undo-allocation of INV-B only, When saved, Then 5 jt returns to customer credit and the payment stays POSTED.
- **AC3 [N]** Given an attempt to edit a posted payment amount, When attempted, Then `INVALID_STATUS_TRANSITION`.
- **AC4 [E]** Given reversal date in a locked period, When reversing, Then `PERIOD_LOCKED`.
- **AC5 [A]** Given a CM, When reversing, Then denied (`payment.reverse` is FIN).

### US-FIN-06 · Issue a correction credit note
**As a** Finance Staff, **I want** to issue a credit note correcting a posted invoice price, **so that** errors are fixed without altering history.
- **Objective:** FIN-06, FIN-09, BR-TAX-06 · **Preconditions:** INV-C posted under tax version v1 · **Related FR:** FR-FIN-06, FR-FIN-09
- **AC1 [P]** Given a price correction of 500,000 approved by CM, When posted, Then CN references INV-C, uses v1 tax rate even if v2 is now effective, and reduces AR.
- **AC2 [N]** Given cumulative notes would exceed INV-C, When submitting, Then `NOTE_EXCEEDS_SOURCE`.
- **AC3 [E]** Given two credit notes submitted concurrently that jointly exceed the source, When both post, Then one is rejected.
- **AC4 [A]** Given the issuer approves own note, When approving, Then `SOD_VIOLATION`.

### US-FIN-07 · Refund a customer credit
**As a** Finance Staff, **I want** to record refunds as separate transactions settling credits, **so that** money out is traceable.
- **Objective:** FIN-08, BR-FIN-07 · **Preconditions:** customer credit 2 jt · **Related FR:** FR-FIN-08
- **AC1 [P]** Given a refund of 2 jt approved by CM, When posted, Then customer credit becomes 0 and the refund register shows it.
- **AC2 [N]** Given a refund of 3 jt, When submitting, Then `REFUND_EXCEEDS_CREDIT`.
- **AC3 [E]** Given a supplier refund received of 1 jt against supplier credit, When posted, Then supplier credit decreases.
- **AC4 [A]** Given a SAL, When creating a refund, Then denied.

### US-FIN-08 · Void an unapplied invoice
**As a** Finance Staff, **I want** to void a wrongly issued invoice with no applications, **so that** mistakes are cancelled cleanly.
- **Objective:** FIN-10 · **Preconditions:** INV-D posted, no payment · **Related FR:** FR-FIN-10
- **AC1 [P]** Given void with reason, When confirmed, Then INV-D VOID and its shipped quantity becomes invoiceable again.
- **AC2 [N]** Given INV-E with a partial payment, When voiding, Then `VOID_NOT_ALLOWED` with guidance to use a credit note.
- **AC3 [E]** Given the void date is in a locked period, When voiding, Then `PERIOD_LOCKED`.
- **AC4 [A]** Given an AUD, When voiding, Then denied.

### US-FIN-09 · Write off a small balance
**As a** Finance Staff, **I want** to write off small residual balances with approval, **so that** ledgers stay clean.
- **Objective:** FIN-11 · **Preconditions:** INV-F open 3,000 · **Related FR:** FR-FIN-11
- **AC1 [P]** Given a write-off of 3,000 approved by CM, When posted, Then INV-F PAID.
- **AC2 [N]** Given write-off 5,000, When submitting, Then `ALLOCATION_EXCEEDS_BALANCE`.
- **AC3 [E]** Given the write-off is rejected, When rejected, Then INV-F stays open.
- **AC4 [A]** Given the creator approves, When approving, Then `SOD_VIOLATION`.

### US-FIN-10 · Lock a period
**As a** Finance Staff, **I want** to lock periods per company, **so that** closed figures cannot change.
- **Objective:** D-13 · **Preconditions:** — · **Related FR:** FR-FIN-12
- **AC1 [P]** Given lock date 30 Nov, When any document dated ≤ 30 Nov is posted, Then `PERIOD_LOCKED`.
- **AC2 [N]** Given a lock date in the future, When saving, Then `VALIDATION_FAILED`.
- **AC3 [E]** Given the lock is moved back to 31 Oct with reason, When saved, Then Tenant Owners are notified and the change is audited.
- **AC4 [A]** Given a CM, When changing the lock date, Then denied.

### US-FIN-11 · Review finance reports
**As a** Finance Staff, **I want** aging, registers and unapplied credits, **so that** I manage receivables and payables.
- **Objective:** FIN-13 · **Preconditions:** — · **Related FR:** FR-FIN-13
- **AC1 [P]** Given posted documents, When viewing AR aging, Then the total equals the sum of open items.
- **AC2 [N]** Given a filter for Company B outside scope, When applied, Then empty results.
- **AC3 [E]** Given an as-of date in the past, When viewing, Then later documents are excluded.
- **AC4 [A]** Given a PUR, When opening finance reports, Then denied.

### US-FIN-12 · Keep historical tax immutable
**As an** Auditor, **I want** posted invoices never to be recalculated, **so that** historical tax is reliable.
- **Objective:** BR-TAX-10/11 · **Preconditions:** INV-G posted under v1 (12% × 11/12) · **Related FR:** FR-FIN-14, FR-MDM-05
- **AC1 [P]** Given TA end-dates v1 and adds v2 with a different factor, When AUD opens INV-G, Then amounts and snapshot show v1 values.
- **AC2 [N]** Given an attempt to "recalculate tax" on INV-G, When attempted, Then no such action exists; only a credit note can correct it.
- **AC3 [E]** Given the customer's NPWP changes after posting, When viewing INV-G, Then the snapshotted NPWP is shown.
- **AC4 [A]** Given an AUD, When viewing tax configuration history, Then before/after of rates is visible in the audit log.

---

## 10. Reports & Analytics

### US-RPT-01 · See my role dashboard
**As a** Warehouse Staff, **I want** a dashboard of my pending tasks, **so that** I know what to do next.
- **Objective:** RPT-01, RPT-05 · **Preconditions:** — · **Related FR:** FR-RPT-01, FR-RPT-05
- **AC1 [P]** Given open receipts, picks and counts in my warehouses, When opening the dashboard, Then each queue shows counts with links and an "as of" time.
- **AC2 [N]** Given finance data exists, When WH opens the dashboard, Then no finance widget is present.
- **AC3 [E]** Given no tasks, When opening, Then a calm empty state per widget is shown.
- **AC4 [A]** Given a widget's underlying report permission is missing, When rendering, Then the widget is omitted.

### US-RPT-02 · Filter reports and save views
**As a** Company Manager, **I want** to filter by branch, BU, warehouse and period and save views, **so that** I analyze quickly.
- **Objective:** RPT-02, RPT-04, RPT-06 · **Preconditions:** — · **Related FR:** FR-RPT-02, FR-RPT-04, FR-RPT-06
- **AC1 [P]** Given filter BU "Retail", December, When applied, Then sales by BU show amounts formatted per company locale (Rp, 0 decimals).
- **AC2 [N]** Given a saved view referencing a company later removed from my scope, When applied, Then only in-scope data appears.
- **AC3 [E]** Given a tenant-scoped TO comparing two companies, When totals are shown, Then they are labelled "combined", not "consolidated".
- **AC4 [A]** Given a branch-scoped CM, When selecting another branch, Then it is not offered.

### US-RPT-03 · Export a large report
**As a** Company Manager, **I want** large exports to run in the background, **so that** I can continue working.
- **Objective:** RPT-03 · **Preconditions:** `data.export` · **Related FR:** FR-RPT-03, FR-NOTIF-03
- **AC1 [P]** Given an export of 200,000 rows, When requested, Then a job runs and I'm notified with a time-limited link.
- **AC2 [N]** Given concurrent export limit reached, When requesting another, Then `RATE_LIMITED`.
- **AC3 [E]** Given I lose `view_cost` before the job runs, When the file is produced, Then cost columns are absent.
- **AC4 [A]** Given an AUD (not AUDX), When exporting, Then denied.

---

## 11. User & Access Management

### US-IAM-01 · Invite a user
**As a** Tenant Administrator, **I want** to invite users with scoped roles, **so that** people get exactly the access they need.
- **Objective:** IAM-01/02 · **Preconditions:** — · **Related FR:** FR-IAM-01, FR-IAM-02, FR-NOTIF-01
- **AC1 [P]** Given an invitation for WH at warehouse WH-SBY, When accepted, Then membership ACTIVE and the user sees only WH-SBY data.
- **AC2 [N]** Given an expired invitation, When accepted, Then `LINK_INVALID`.
- **AC3 [E]** Given the invitee already has an identity in another tenant, When accepting, Then the same identity is linked (one login, one MFA).
- **AC4 [A]** Given TA attempts to invite someone as TO, When submitting, Then denied.

### US-IAM-02 · Assign roles at the right scope
**As a** Tenant Owner, **I want** to assign predefined roles per company, branch or warehouse, **so that** access follows our structure.
- **Objective:** IAM-03/04 · **Preconditions:** — · **Related FR:** FR-IAM-03, FR-IAM-04
- **AC1 [P]** Given CM at branch SBY, When the user lists POs, Then only SBY POs appear.
- **AC2 [N]** Given an attempt to scope a role to a Business Unit, When saving, Then BU is not selectable (`VALIDATION_FAILED` via direct request).
- **AC3 [E]** Given removing the last Tenant Owner, When saving, Then `LAST_OWNER`.
- **AC4 [A]** Given TA tries to grant themselves TO, When saving, Then denied.
- **AC5 [A]** Given a Tenant Owner, When they add, change or remove a role assignment or scope on their own membership, Then `SELF_ROLE_ASSIGNMENT_PROHIBITED` and nothing changes (AZ-10).

### US-IAM-03 · Disable a membership
**As a** Tenant Administrator, **I want** disabling a user to cut access immediately, **so that** leavers cannot act.
- **Objective:** IAM-05 · **Preconditions:** user signed in · **Related FR:** FR-IAM-05
- **AC1 [P]** Given disable with reason, When saved, Then the user's next request in this tenant is rejected and sessions are revoked.
- **AC2 [N]** Given TA disables a TO, When saving, Then denied.
- **AC3 [E]** Given the user had pending approvals, When disabled, Then those approvals remain pending for other eligible approvers.
- **AC4 [A]** Given a CM, When disabling a user, Then denied.

### US-IAM-04 · Enforce MFA for privileged roles
**As a** Tenant Owner, **I want** MFA enforced for administrators, **so that** privileged accounts are protected.
- **Objective:** IAM-06 · **Preconditions:** — · **Related FR:** FR-IAM-06
- **AC1 [P]** Given a TA without MFA, When signing in, Then they must enroll before any data screen.
- **AC2 [N]** Given wrong TOTP 5 times, When trying again, Then `RATE_LIMITED`/`MFA_FACTOR_LOCKED`.
- **AC3 [E]** Given TO enables tenant-wide enforcement, When a WH next signs in, Then enrollment is required.
- **AC4 [A]** Given a CM, When changing MFA policy, Then denied.

### US-IAM-05 · Switch tenant
**As a** user with two memberships, **I want** to switch tenants explicitly, **so that** I never mix data between organizations.
- **Objective:** IAM-07 · **Preconditions:** ACTIVE in T1 and T2 · **Related FR:** FR-IAM-07
- **AC1 [P]** Given I switch from T1 to T2, When the switch completes, Then all views reload in T2 context and the top bar shows T2.
- **AC2 [N]** Given my T2 membership is disabled, When switching, Then T2 is not offered.
- **AC3 [E]** Given an unsaved T1 draft, When switching, Then I'm warned and the draft is not carried into T2.
- **AC4 [A]** Given a request for a T1 record while T2 is active, When sent, Then `NOT_FOUND`.

### US-IAM-06 · Reset my password
**As a** user, **I want** a secure password reset that still requires MFA, **so that** account recovery doesn't weaken security.
- **Objective:** IAM-09 · **Preconditions:** — · **Related FR:** FR-IAM-09, FR-NOTIF-06
- **AC1 [P]** Given a reset link used within validity, When a new password is set, Then other sessions are revoked and a notification is sent.
- **AC2 [N]** Given a used or expired link, When opened, Then a generic invalid-link message appears.
- **AC3 [E]** Given an unknown email, When requesting reset, Then the same response appears as for known emails.
- **AC4 [A]** Given the password was reset, When signing in, Then TOTP is still required.

### US-IAM-07 · Choose my language
**As a** user, **I want** to choose English or Bahasa Indonesia, **so that** I work in my preferred language while numbers follow company conventions.
- **Objective:** R-09 · **Preconditions:** company locale id-ID · **Related FR:** FR-IAM-10, FR-L10N-01, FR-L10N-03, FR-L10N-05
- **AC1 [P]** Given language ID, When viewing a PO, Then labels and statuses are in Bahasa Indonesia (e.g., DISETUJUI).
- **AC2 [P]** Given language EN, When viewing amounts, Then they show `Rp 1.500.000` (id-ID formatting, 0 decimals).
- **AC3 [E]** Given a missing translation key, When rendered, Then EN fallback appears and the gap is logged.
- **AC4 [N]** Given an unsupported language code via direct request, When saved, Then `VALIDATION_FAILED`.
- **AC5 [A]** Given any user, When changing another user's language, Then denied.

---

## 12. Tenancy and isolation

### US-SEC-01 · Tenant and scope isolation
**As a** Tenant Owner, **I want** our data unreachable by any other tenant or out-of-scope user, **so that** confidentiality is guaranteed.
- **Objective:** G4, BR-TEN-01…06 · **Preconditions:** tenants T1, T2 · **Related FR:** FR-IAM-03, FR-NFR-SEC-01, FR-NFR-SEC-03
- **AC1 [N]** Given a T2 user who knows a T1 PO ID, When requesting it, Then `NOT_FOUND` (same as non-existent) and the attempt is audited.
- **AC2 [N]** Given a payload with tenant ID T1 sent by a T2 user, When creating a document, Then the server uses T2 context and rejects T1 references (`CROSS_COMPANY_REFERENCE`/`NOT_FOUND`).
- **AC3 [P]** Given a company-scoped FIN of Company A, When listing invoices, Then only Company A invoices appear.
- **AC4 [E]** Given a T1 PO referencing a T2 supplier ID, When saving, Then rejected.
- **AC5 [A]** Given an export job by a T1 user, When executed, Then the file contains only T1 data within the user's scopes.

### US-SEC-02 · Approve time-limited support access
**As a** Tenant Owner, **I want** to approve read-only, time-limited support sessions, **so that** platform staff can help without standing access.
- **Objective:** D-11 · **Preconditions:** PSA requests session · **Related FR:** FR-TEN-07, FR-NOTIF-07
- **AC1 [P]** Given TO approves a 4-hour read-only session, When PSA works, Then reads succeed, a banner is visible, and each action is audited "on behalf of session".
- **AC2 [N]** Given read-only mode, When PSA attempts to edit a record, Then `SUPPORT_SESSION_READ_ONLY`.
- **AC3 [E]** Given a requested duration of 30 h, When submitting, Then `VALIDATION_FAILED` (≤ 24 h); and a session reaching 24 h expires automatically.
- **AC4 [A]** Given a TA, When approving the session, Then denied (TO only).

---

## 13. MFA enrollment, recovery and reset

### US-MFA-01 · Enroll MFA with recovery codes
**As a** Tenant Administrator, **I want** to enroll an authenticator and receive recovery codes once, **so that** I can sign in securely and recover if I lose my device.
- **Objective:** MFA-01 · **Preconditions:** password verified · **Related FR:** FR-MFA-01
- **AC1 [P]** Given a valid TOTP code, When enrolling, Then 10 recovery codes are shown once with print/download options.
- **AC2 [N]** Given an invalid TOTP code, When enrolling, Then `VALIDATION_FAILED`.
- **AC3 [E]** Given codes are regenerated, When an old code is used, Then it fails.
- **AC4 [A]** Given any admin, When viewing another user's recovery codes, Then no such capability exists.

### US-MFA-02 · Recover with a recovery code
**As a** user who lost my phone, **I want** to sign in with a recovery code, **so that** I regain access without waiting for an administrator.
- **Objective:** MFA-02 · **Preconditions:** codes available · **Related FR:** FR-MFA-02, FR-MFA-09, FR-NOTIF-06
- **AC1 [P]** Given a valid code, When used, Then I must re-enroll TOTP before any data access, and a notification is sent to my verified email.
- **AC2 [N]** Given the same code again, When used, Then it fails.
- **AC3 [E]** Given 2 codes remain after use, When signed in, Then I'm prompted to regenerate.
- **AC4 [A]** Given repeated wrong codes beyond the limit, When trying again, Then `MFA_FACTOR_LOCKED`, and the Tenant Owner(s) and I are alerted.

### US-MFA-03 · Tenant-assisted reset (Path T)
**As a** Tenant Administrator, **I want** to reset MFA for a single-tenant operational user after verifying identity, **so that** they can resume work quickly.
- **Objective:** MFA-03, MFA-06, MFA-07 · **Preconditions:** subject WH with one ACTIVE membership, no admin roles · **Related FR:** FR-MFA-03, FR-MFA-06, FR-MFA-07
- **AC1 [P]** Given a verification record and reason, When TA resets, Then the TOTP secret is deleted, all recovery codes invalidated, all sessions revoked, an enrollment link sent to the verified email, and the event audited without secrets.
- **AC2 [N]** Given no verification record, When resetting, Then `VALIDATION_FAILED`.
- **AC3 [E]** Given the subject has a **pending invitation** to another tenant, When TA resets, Then `MFA_RESET_PATH_P_REQUIRED` (A-20).
- **AC4 [E]** Given the subject's password is known to an attacker, When they try to re-enroll without the emailed link, Then re-enrollment cannot complete.
- **AC5 [A]** Given TA attempts to reset their own MFA, When submitting, Then `MFA_SELF_RESET_FORBIDDEN`.

### US-MFA-04 · Block tenant reset of multi-tenant or privileged identities
**As a** Tenant Owner, **I want** tenant admins prevented from resetting MFA for identities that reach other tenants or hold admin roles, **so that** one tenant cannot weaken another tenant's security.
- **Objective:** MFA-04, R-07 · **Preconditions:** CM active in T1 and T2 · **Related FR:** FR-MFA-04
- **AC1 [N]** Given T1's TA attempts Path T for that CM, When submitting, Then `MFA_RESET_PATH_P_REQUIRED` with guidance to contact platform support.
- **AC2 [N]** Given a subject who is TA in any tenant, When Path T attempted, Then blocked.
- **AC3 [P]** Given a single-tenant WH, When Path T attempted, Then allowed.
- **AC4 [E]** Given eligibility changes between request and execution (subject invited elsewhere), When executing, Then blocked at execution.
- **AC5 [A]** Given a CM attempts any reset, When submitting, Then denied.

### US-MFA-05 · Platform-controlled reset with dual control (Path P)
**As a** Platform Super Administrator, **I want** privileged and multi-tenant MFA resets to need a second operator's approval, **so that** no single person can take over an account.
- **Objective:** MFA-05…10 · **Preconditions:** two PSAs (A, B) · **Related FR:** FR-MFA-05, FR-MFA-06, FR-MFA-07, FR-MFA-08, FR-MFA-10, FR-NOTIF-06
- **AC1 [P]** Given A opens a request with verification for a multi-tenant CM, When B approves, Then effects apply atomically, the subject is notified at the verified email (and previous email if changed within 30 days), Tenant Owners of both tenants are notified, and audit records exist in platform and both tenants.
- **AC2 [N]** Given A tries to approve their own request, When approving, Then `SOD_VIOLATION`.
- **AC3 [E]** Given no approval within 24 h, When the expiry job runs, Then the request becomes EXPIRED.
- **AC4 [E]** Given the subject is a PSA, When reset requested, Then two *other* PSAs are required.
- **AC5 [A]** Given a Tenant Owner, When attempting Path P actions, Then denied.

---

## 14. Audit

### US-AUD-01 · Inspect a record's history
**As an** Auditor, **I want** a complete, redacted history of every record, **so that** I can verify who did what and when.
- **Objective:** AUD-01/02/04/07 · **Preconditions:** `audit.view` · **Related FR:** FR-AUD-01, FR-AUD-02, FR-AUD-04, FR-AUD-07
- **AC1 [P]** Given a PO with three approvals, When opening its history, Then submission, each decision (actor, level, time, comment, policy version) and posting are listed.
- **AC2 [N]** Given AUD lacks `view_cost`, When viewing a cost-field change, Then "changed" is shown without values.
- **AC3 [E]** Given a support-session action, When viewed, Then it shows the platform admin and session ID.
- **AC4 [A]** Given an AUD scoped to branch SBY, When searching, Then only SBY-scope records appear.

### US-AUD-02 · Guarantee no secrets in audit or logs
**As a** Tenant Owner, **I want** assurance that credentials and tokens never appear in audit or logs, **so that** audit data cannot be used to compromise accounts.
- **Objective:** AUD-06/08/09 · **Preconditions:** — · **Related FR:** FR-AUD-06, FR-AUD-08, FR-AUD-09
- **AC1 [P]** Given a password change, When audited, Then the record says `password_changed: true` only.
- **AC2 [N]** Given a new unclassified field added to an entity, When changed, Then it is excluded from the audit diff.
- **AC3 [E]** Given a test log seeded with a token-like string, When the secret scan runs, Then it is detected and the build fails.
- **AC4 [A]** Given PSA views platform audit for a Path P reset, When reading, Then no TOTP secret, code or link is present.

### US-AUD-03 · Export audit records safely
**As an** Auditor with export, **I want** to export audit records with masking, **so that** external review is possible without exposing personal data.
- **Objective:** AUD-03/05/10 · **Preconditions:** role AUDX · **Related FR:** FR-AUD-10, FR-AUD-03, FR-AUD-05
- **AC1 [P]** Given a date-range export, When produced, Then RESTRICTED fields are masked.
- **AC2 [N]** Given any interface, When attempting to edit or delete an audit record, Then no such capability exists.
- **AC3 [E]** Given records older than the retention period, When the purge job runs, Then the purge itself is audited.
- **AC4 [A]** Given AUD without export, When exporting, Then denied.

---

## 15. Story index
| Module | Stories | IDs |
|---|---|---|
| Organization | 5 | US-ORG-01…05 |
| Master data | 5 | US-MDM-01…05 |
| Inventory | 9 | US-INV-01…09 |
| Warehouse | 5 | US-WHS-01…05 |
| Supplier | 4 | US-SUP-01…04 |
| Purchasing | 8 | US-PUR-01…08 |
| Sales | 7 | US-SAL-01…07 |
| Customer | 2 | US-CUS-01…02 |
| Finance | 12 | US-FIN-01…12 |
| Reports | 3 | US-RPT-01…03 |
| Identity & access | 7 | US-IAM-01…07 |
| Tenancy & isolation | 2 | US-SEC-01…02 |
| MFA | 5 | US-MFA-01…05 |
| Audit | 3 | US-AUD-01…03 |
| **Total** | **77** | |

Requirements without a dedicated story are listed with reasons in the [Traceability Matrix](traceability-matrix.md) §3.
