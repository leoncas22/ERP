# STOCKWISE — Cross-Document Traceability Matrix

| Field | Value |
|---|---|
| Document | Cross-document traceability matrix (companion to Deliverables 02–07; architecture traceability is in [08 §15](08-system-architecture.md)) |
| Version | **1.1 — APPROVED** (PO 2026-12-16; regenerated after the v1.1 decision edits) |
| Date | 2026-12-16 |
| Baseline | PRD v1.2 — Approved Product Requirements Baseline (2026-12-16); Discovery v1.2 |
| Sources | [02-prd.md](02-prd.md) · [03-functional-requirements.md](03-functional-requirements.md) · [04-user-stories-acceptance-criteria.md](04-user-stories-acceptance-criteria.md) · [05-role-permission-matrix.md](05-role-permission-matrix.md) · [06-business-process-workflows.md](06-business-process-workflows.md) · [07-ui-ux-design-requirements.md](07-ui-ux-design-requirements.md) |
| Scope boundary | Product planning only. No architecture, database, API, or code. API endpoints are **not** traced because the API specification (Deliverable 10) is not authorized; the FR "Authorization" and "Processing" sections are the contract a future API must satisfy. |

## 1. Method

The matrix was produced by parsing the source documents rather than by hand, and every reference was checked for existence:

1. **PRD IDs** were taken from the requirement tables in 02 (all modules, L10N, NOTIF and all NFR groups).
2. **FR → PRD, Workflow, UX** links come from each FR's `Trace:` line in 03; **FR → Permission** from the backticked codes in its `Authorization:` line.
3. **Story → FR** links come from each story's `Related FR:` line in 04; **acceptance criteria** are the story's `ACn [P|N|E|A]` items.
4. Every referenced UX ID was checked against 07, every workflow ID against 06, and every permission code against the catalog in 05.

**Legend.** Pri = PRD priority. AC tags: P positive, N negative, E edge, A authorization. Footnote markers: ¹ no own permission, ² no workflow, ³ no UI. Each marker is explained per requirement in §4.

## 2. Coverage summary

| Check | Result |
|---|---|
| PRD requirement IDs | 172 (MUST 116, SHOULD 12, LATER 8, NFR 36) |
| In-scope requirements (MUST + SHOULD + NFR) with an FR or NFR verification spec | **164 / 164** |
| LATER requirements | 8: deliberately not specified (03 §18); listed in §5 |
| Functional requirement blocks (03) | 129 (1 without a PRD requirement ID; see note) |
| NFR verification specs (03 §17) | 36 |
| FRs covered by ≥ 1 user story | **129 / 129** |
| NFR specs covered by a user story | 2 / 36; the rest are verified by test specs, not stories (§4.4) |
| User stories / acceptance criteria | 77 / 347 (P 92, N 85, E 92, A 78) |
| Stories with all four AC types (P, N, E, A) | 77 / 77 |
| FRs with ≥ 1 permission code / with a documented reason instead | 91 / 38 |
| FRs with a workflow / with a documented reason instead | 113 / 16 |
| FRs with a UX requirement / with a documented reason instead | 124 / 5 |
| Dangling references (undefined FR, UX, workflow or permission IDs) | **0** |
| Requirements silently omitted | **0** |

**Note.** FR-TEN-07 traces to a business rule rather than a PRD requirement ID (FR-TEN-07 implements BR-TEN-07 support access, which the PRD states as a rule only). It is included in the module tables below.

## 3. Forward matrix: PRD → FR → User Story / AC → Permission → Workflow → UI/UX

Acceptance criteria are cited as the story's AC range. Each story's AC set covers P, N, E and A cases.

### 3.1 ORG — Organization & tenancy

| PRD | Pri | Functional requirement | User story · AC | Permission(s) | Workflow | UI/UX |
|---|---|---|---|---|---|---|
| ORG-01 | MUST | FR-ORG-01 · Provision tenant | US-ORG-01 (AC1–AC5) | `platform.tenant.provision`, `platform.tenant.view` | W01 | UX-SEC-01, UX-FRM-01 |
| ORG-02 | MUST | FR-ORG-02 · Manage organization units | US-ORG-02 (AC1–AC7) | `tenant.org.manage`, `warehouse.bin.manage` | W02 | UX-FRM-01, UX-TBL-01, UX-MOD-02 |
| ORG-03 | MUST | FR-ORG-03 · Company settings | US-ORG-02 (AC1–AC7) | `tenant.org.manage`, `tenant.numbering.manage` | W02 | UX-FRM-01, UX-FRM-09, UX-L10N-03 |
| ORG-04 | MUST | FR-ORG-04 · Suspend / reactivate tenant | US-ORG-04 (AC1–AC6) | `platform.tenant.suspend`, `platform.tenant.view` | W25 | UX-SEC-04, UX-MOD-03 |
| ORG-05 | MUST | FR-ORG-05 · Operational settings | US-ORG-03 (AC1–AC6) | `tenant.settings.manage`, `tenant.approval_matrix.manage` | W02 | UX-FRM-01, UX-APR-05 |
| ORG-06 | MUST | FR-ORG-06 · Tenant data export | US-ORG-04 (AC1–AC6)<br>US-ORG-05 (AC1–AC4) | `tenant.data_export` | W25 | UX-FDB-07, UX-TBL-10 |
| ORG-07 | MUST | FR-ORG-07 · Default Head Office branch | US-ORG-02 (AC1–AC7) | `tenant.org.manage` | W02 | UX-FRM-01 |
| ORG-08 | LATER | — deferred (03 §18) | — | — | — | — |
| BR-TEN-07 | MUST | FR-TEN-07 · Support access session | US-SEC-02 (AC1–AC4) | `platform.support_access.request`, `tenant.support_access.approve` | W24 | UX-SEC-05, UX-MOD-03 |

### 3.2 MDM — Master data

| PRD | Pri | Functional requirement | User story · AC | Permission(s) | Workflow | UI/UX |
|---|---|---|---|---|---|---|
| MDM-01 | MUST | FR-MDM-01 · Item master | US-MDM-01 (AC1–AC6) | `item.manage`, `item.view` | W04 | UX-FRM-01, UX-TBL-01 |
| MDM-02 | MUST | FR-MDM-02 · UoM and conversions | US-MDM-01 (AC1–AC6) | `item.manage` | W04 | UX-FRM-03 |
| MDM-03 | MUST | FR-MDM-03 · Company enablement of shared masters | US-MDM-01 (AC1–AC6) | `item.manage`, `supplier.manage`, `customer.manage`, `tax.manage` | W04 | UX-FRM-01 |
| MDM-04 | MUST | FR-MDM-04 · Price lists | US-MDM-03 (AC1–AC4) | `price_list.manage`, `price_list.view` | W13 | UX-TBL-01, UX-FRM-04 |
| MDM-05 | MUST | FR-MDM-05 · Tax rules configuration | US-MDM-02 (AC1–AC6)<br>US-FIN-12 (AC1–AC4) | `tax.manage`, `tax.view` | W04 | UX-FRM-05, UX-TBL-01 |
| MDM-06 | MUST | FR-MDM-06 · Payment terms | US-MDM-04 (AC1–AC4) | `reference_data.manage` | W02 | UX-TBL-01 |
| MDM-07 | MUST | FR-MDM-07 · Reason codes | US-MDM-04 (AC1–AC4)<br>US-INV-03 (AC1–AC5) | `reference_data.manage` | W18 | UX-MOD-04 |
| MDM-08 | MUST | FR-MDM-08 · CSV import | US-MDM-05 (AC1–AC4)<br>US-INV-01 (AC1–AC4) | `masterdata.import`, `inventory.opening_stock.post` | W02 | UX-FDB-07, UX-TBL-09 |
| MDM-09 | SHOULD | FR-MDM-09 · Barcodes | US-MDM-01 (AC1–AC6)<br>US-WHS-05 (AC1–AC4) | `item.manage` | W14 | UX-RSP-04, UX-FRM-08 |
| MDM-10 | MUST | FR-MDM-10 · Item attribute lock | US-MDM-01 (AC1–AC6) | `item.manage` | W04 | UX-FRM-02 |
| MDM-11 | LATER | — deferred (03 §18) | — | — | — | — |

### 3.3 INV — Inventory

| PRD | Pri | Functional requirement | User story · AC | Permission(s) | Workflow | UI/UX |
|---|---|---|---|---|---|---|
| INV-01 | MUST | FR-INV-01 · Stock movement ledger | US-INV-04 (AC1–AC7) | — ¹ | W-VAL | UX-DET-04, UX-DET-05 |
| INV-02 | MUST | FR-INV-02 · Stock balances | US-INV-05 (AC1–AC5) | `inventory.view`, `view_cost` | W-VAL | UX-TBL-06, UX-DET-04 |
| INV-03 | MUST | FR-INV-03 · Stock issue | US-INV-02 (AC1–AC5) | `inventory.issue.create`, `inventory.issue.approve` | W10 | UX-FRM-03, UX-APR-02 |
| INV-04 | MUST | FR-INV-04 · Stock adjustment | US-INV-03 (AC1–AC5)<br>US-INV-07 (AC1–AC6) | `inventory.adjustment.create`, `inventory.adjustment.approve`, `inventory.cost.enter`, `view_cost` | W18 | UX-FRM-03, UX-APR-02 |
| INV-05 | MUST | FR-INV-05 · Stock opname | US-INV-07 (AC1–AC6) | `inventory.opname.manage`, `inventory.opname.count`, `inventory.opname.approve` | W17 | UX-RSP-04, UX-TBL-05, UX-APR-02 |
| INV-06 | MUST | FR-INV-06 · Opening stock | US-INV-01 (AC1–AC4) | `inventory.opening_stock.post`, `view_cost` | W02 | UX-FRM-03, UX-FDB-07 |
| INV-07 | MUST | FR-INV-07 · Moving weighted average valuation | US-INV-04 (AC1–AC7)<br>US-INV-06 (AC1–AC5)<br>US-INV-09 (AC1–AC5) | `view_cost` | W-VAL | UX-DET-05 |
| INV-08 | MUST | FR-INV-08 · Stock and valuation cards | US-INV-06 (AC1–AC5) | `inventory.view`, `view_cost` | W-VAL | UX-DET-04, UX-DET-05 |
| INV-09 | SHOULD | FR-INV-09 · Reorder levels | US-INV-08 (AC1–AC4) | `inventory.reorder.manage`, `report.inventory.view` | W05 | UX-TBL-05 |
| INV-10 | MUST | FR-INV-10 · No negative inventory | US-INV-05 (AC1–AC5) | — ¹ | W-VAL | UX-FDB-03 |
| INV-11 | LATER | — deferred (03 §18) | — | — | — | — |

### 3.4 WHS — Warehouse operations

| PRD | Pri | Functional requirement | User story · AC | Permission(s) | Workflow | UI/UX |
|---|---|---|---|---|---|---|
| WHS-01 | MUST | FR-WHS-01 · Goods receipt | US-INV-04 (AC1–AC7)<br>US-INV-09 (AC1–AC5)<br>US-WHS-01 (AC1–AC5) | `inventory.receipt.post`, `inventory.reversal.post` | W07 | UX-RSP-04, UX-FRM-03, UX-FDB-03 |
| WHS-02 | MUST | FR-WHS-02 · Warehouse transfer | US-WHS-02 (AC1–AC5) | `inventory.transfer.create`, `inventory.transfer.approve`, `inventory.transfer.dispatch`, `inventory.transfer.receive`, `inventory.adjustment.approve` | W11 | UX-FRM-03, UX-STS-05 |
| WHS-03 | MUST | FR-WHS-03 · Pick list | US-WHS-03 (AC1–AC5) | `warehouse.pick.execute` | W14 | UX-RSP-04, UX-TBL-08 |
| WHS-04 | SHOULD | FR-WHS-04 · Packing | US-WHS-03 (AC1–AC5) | `warehouse.pack.execute` | W14 | UX-RSP-04 |
| WHS-05 | MUST | FR-WHS-05 · Shipment posting | US-INV-09 (AC1–AC5)<br>US-WHS-03 (AC1–AC5) | `warehouse.shipment.post`, `inventory.reversal.post` | W14 | UX-FRM-03, UX-FDB-03 |
| WHS-06 | MUST | FR-WHS-06 · Bins and bin moves | US-WHS-04 (AC1–AC4) | `inventory.bin_move.post`, `warehouse.bin.manage` | W11 | UX-FRM-03 |
| WHS-07 | SHOULD | FR-WHS-07 · Handheld task screens | US-WHS-05 (AC1–AC4) | — ¹ | W07, W14, W17 | UX-RSP-04 |
| WHS-08 | MUST | FR-WHS-08 · Opname freeze | US-INV-07 (AC1–AC6) | — ¹ | W17 | UX-FDB-03 |

### 3.5 SUP — Suppliers

| PRD | Pri | Functional requirement | User story · AC | Permission(s) | Workflow | UI/UX |
|---|---|---|---|---|---|---|
| SUP-01 | MUST | FR-SUP-01 · Supplier master | US-SUP-01 (AC1–AC4) | `supplier.manage`, `supplier.view` | W06 | UX-FRM-01, UX-FRM-09 |
| SUP-02 | MUST | FR-SUP-02 · Supplier company enablement | US-SUP-01 (AC1–AC4) | `supplier.manage` | W06 | UX-FRM-01 |
| SUP-03 | MUST | FR-SUP-03 · Supplier status | US-SUP-02 (AC1–AC4) | `supplier.status.manage` | W06, W09 | UX-STS-01 |
| SUP-04 | MUST | FR-SUP-04 · Supplier statement | US-SUP-04 (AC1–AC4) | `supplier.view`, `finance.view` | W09 | UX-DET-06, UX-TBL-01 |
| SUP-05 | SHOULD | FR-SUP-05 · Bank-detail change control | US-SUP-03 (AC1–AC4) | `supplier.bank.manage`, `supplier.bank.confirm`, `restricted_data.reveal` | W09 | UX-FRM-09, UX-APR-04 |

### 3.6 PUR — Purchasing

| PRD | Pri | Functional requirement | User story · AC | Permission(s) | Workflow | UI/UX |
|---|---|---|---|---|---|---|
| PUR-01 | MUST | FR-PUR-01 · Purchase request | US-PUR-01 (AC1–AC4) | `purchase_request.create`, `purchase_request.approve` | W05 | UX-FRM-03, UX-APR-02 |
| PUR-02 | MUST | FR-PUR-02 · Convert PR to PO | US-PUR-02 (AC1–AC4) | `purchase_order.create` | W05, W06 | UX-TBL-08 |
| PUR-03 | MUST | FR-PUR-03 · Purchase order | US-PUR-03 (AC1–AC5) | `purchase_order.create`, `purchase_order.approve` | W06 | UX-FRM-03, UX-FRM-05, UX-APR-02 |
| PUR-04 | SHOULD | FR-PUR-04 · PO revision | US-PUR-04 (AC1–AC4) | `purchase_order.create`, `purchase_order.approve` | W06 | UX-DET-02 |
| PUR-05 | MUST | FR-PUR-05 · Over-receipt control | US-WHS-01 (AC1–AC5) | — ¹ | W07 | UX-FDB-03 |
| PUR-06 | MUST | FR-PUR-06 · Short-close PO | US-PUR-05 (AC1–AC4) | `purchase_order.close` | W06 | UX-MOD-04 |
| PUR-07 | MUST | FR-PUR-07 · Supplier invoice registration | US-PUR-06 (AC1–AC5) | `supplier_invoice.create`, `supplier_invoice.override` | W08 | UX-FRM-05, UX-FDB-04, UX-APR-02 |
| PUR-08 | MUST | FR-PUR-08 · Purchase return | US-PUR-07 (AC1–AC4) | `purchase_return.create`, `purchase_return.approve`, `purchase_return.ship`, `debit_note.issue` | W20 | UX-FRM-03, UX-APR-02 |
| PUR-09 | MUST | FR-PUR-09 · Purchasing reports | US-PUR-08 (AC1–AC4) | `report.purchasing.view`, `view_cost` | W06 | UX-TBL-01, UX-TBL-07 |

### 3.7 SAL — Sales

| PRD | Pri | Functional requirement | User story · AC | Permission(s) | Workflow | UI/UX |
|---|---|---|---|---|---|---|
| SAL-01 | MUST | FR-SAL-01 · Sales order with server pricing | US-SAL-01 (AC1–AC5) | `sales_order.create`, `price_list.view` | W13 | UX-FRM-03, UX-FRM-04, UX-FRM-05 |
| SAL-02 | MUST | FR-SAL-02 · Price and tax snapshot | US-SAL-01 (AC1–AC5) | `sales_order.create` | W13 | UX-FRM-04 |
| SAL-03 | MUST | FR-SAL-03 · Discount and credit approval | US-SAL-02 (AC1–AC5) | `sales_order.approve` | W13 | UX-APR-02, UX-FDB-04 |
| SAL-04 | MUST | FR-SAL-04 · Reservation and backorder on confirmation | US-INV-05 (AC1–AC5)<br>US-SAL-03 (AC1–AC4) | `sales_order.create` | W12, W13 | UX-STS-05, UX-TBL-05 |
| SAL-05 | MUST | FR-SAL-05 · Backorder allocation | US-SAL-04 (AC1–AC4) | `sales_order.backorder.allocate` | W12 | UX-TBL-08, UX-DSH-03 |
| SAL-06 | MUST | FR-SAL-06 · Cancellation releases reservations | US-SAL-05 (AC1–AC4) | `sales_order.create` | W13 | UX-MOD-02 |
| SAL-07 | SHOULD | FR-SAL-07 · Reservation expiry (optional) | US-SAL-06 (AC1–AC4) | `tenant.settings.manage`, `system.job.execute` | W12 | UX-FRM-01 |
| SAL-08 | MUST | FR-SAL-08 · Partial shipment tracking | US-WHS-03 (AC1–AC5) | `sales_order.create` | W14 | UX-STS-05 |
| SAL-09 | MUST | FR-SAL-09 · Sales return | US-SAL-07 (AC1–AC5) | `sales_return.create`, `sales_return.approve`, `sales_return.receive`, `sales_return.unreferenced`, `credit_note.issue` | W19 | UX-FRM-03, UX-APR-02 |
| SAL-10 | LATER | — deferred (03 §18) | — | — | — | — |

### 3.8 CUS — Customers

| PRD | Pri | Functional requirement | User story · AC | Permission(s) | Workflow | UI/UX |
|---|---|---|---|---|---|---|
| CUS-01 | MUST | FR-CUS-01 · Customer master | US-CUS-01 (AC1–AC4) | `customer.manage`, `customer.view` | W13 | UX-FRM-01, UX-FRM-09 |
| CUS-02 | SHOULD | FR-CUS-02 · Credit check | US-SAL-02 (AC1–AC5) | `customer.credit_limit.manage` | W13 | UX-FDB-04 |
| CUS-03 | MUST | FR-CUS-03 · Customer statement and aging | US-CUS-02 (AC1–AC4) | `customer.view`, `finance.view` | W16 | UX-DET-06, UX-TBL-01 |
| CUS-04 | SHOULD | FR-CUS-04 · Customer groups | US-MDM-03 (AC1–AC4) | `customer.manage` | W13 | UX-TBL-07 |

### 3.9 FIN — Finance (AR/AP)

| PRD | Pri | Functional requirement | User story · AC | Permission(s) | Workflow | UI/UX |
|---|---|---|---|---|---|---|
| FIN-01 | MUST | FR-FIN-01 · Sales invoice | US-FIN-01 (AC1–AC5) | `sales_invoice.create` | W15 | UX-FRM-05, UX-DET-01 |
| FIN-02 | MUST | FR-FIN-02 · Customer payment and allocation | US-FIN-02 (AC1–AC5) | `payment.create`, `payment.post` | W16, W-ALLOC | UX-FRM-03, UX-TBL-08 |
| FIN-03 | MUST | FR-FIN-03 · Supplier payment and allocation | US-FIN-03 (AC1–AC4) | `payment.create`, `payment.approve`, `payment.post` | W09, W-ALLOC | UX-FRM-03, UX-APR-02 |
| FIN-04 | MUST | FR-FIN-04 · Duplicate payment protection | US-FIN-04 (AC1–AC4) | `payment.duplicate_confirm` | W09, W16 | UX-FDB-04 |
| FIN-05 | MUST | FR-FIN-05 · Payment correction by reversal | US-FIN-05 (AC1–AC5) | `payment.reverse` | W-ALLOC | UX-MOD-02, UX-DET-03 |
| FIN-06 | MUST | FR-FIN-06 · Customer credit note | US-SAL-07 (AC1–AC5)<br>US-FIN-06 (AC1–AC4) | `credit_note.issue`, `note.approve` | W21 | UX-FRM-05, UX-APR-02 |
| FIN-07 | MUST | FR-FIN-07 · Supplier debit note | US-PUR-07 (AC1–AC4) | `debit_note.issue`, `note.approve` | W21 | UX-FRM-05, UX-APR-02 |
| FIN-08 | MUST | FR-FIN-08 · Refunds | US-FIN-07 (AC1–AC4) | `refund.create`, `refund.approve` | W22 | UX-FRM-03, UX-APR-02 |
| FIN-09 | MUST | FR-FIN-09 · Note amount limit | US-FIN-06 (AC1–AC4) | — ¹ | W21 | UX-FDB-01 |
| FIN-10 | MUST | FR-FIN-10 · Invoice void | US-FIN-08 (AC1–AC4) | `sales_invoice.void`, `supplier_invoice.void` | W15, W08 | UX-MOD-02 |
| FIN-11 | SHOULD | FR-FIN-11 · Write-off | US-FIN-09 (AC1–AC4) | `write_off.create`, `write_off.approve` | W16 | UX-APR-02 |
| FIN-12 | MUST | FR-FIN-12 · Period lock | US-FIN-10 (AC1–AC4) | `period_lock.manage` | W-ALLOC | UX-FRM-07, UX-MOD-03 |
| FIN-13 | MUST | FR-FIN-13 · Finance reports | US-FIN-11 (AC1–AC4) | `report.finance.view`, `finance.view` | W-ALLOC | UX-TBL-01, UX-TBL-10 |
| FIN-14 | MUST | FR-FIN-14 · Tax calculation and snapshot | US-MDM-02 (AC1–AC6)<br>US-PUR-06 (AC1–AC5)<br>US-FIN-01 (AC1–AC5)<br>US-FIN-12 (AC1–AC4) | `tax.override` | W15, W08, W21 | UX-FRM-05, UX-DET-01 |
| FIN-15 | LATER | — deferred (03 §18) | — | — | — | — |

### 3.10 RPT — Reporting

| PRD | Pri | Functional requirement | User story · AC | Permission(s) | Workflow | UI/UX |
|---|---|---|---|---|---|---|
| RPT-01 | MUST | FR-RPT-01 · Role dashboards | US-RPT-01 (AC1–AC4) | `report.inventory.view`, `report.purchasing.view`, `report.sales.view`, `report.finance.view`, `report.control.view` | — ² | UX-DSH-01, UX-DSH-02, UX-DSH-03, UX-DSH-05 |
| RPT-02 | MUST | FR-RPT-02 · Report filters | US-RPT-02 (AC1–AC4) | `report.inventory.view`, `report.purchasing.view`, `report.sales.view`, `report.finance.view`, `report.control.view` | — ² | UX-TBL-07 |
| RPT-03 | MUST | FR-RPT-03 · Background exports | US-ORG-05 (AC1–AC4)<br>US-RPT-03 (AC1–AC4) | `data.export` | — ² | UX-FDB-07, UX-TBL-10 |
| RPT-04 | SHOULD | FR-RPT-04 · Saved views | US-RPT-02 (AC1–AC4) | `report.inventory.view`, `report.purchasing.view`, `report.sales.view`, `report.finance.view`, `report.control.view` | — ² | UX-TBL-03, UX-TBL-07 |
| RPT-05 | MUST | FR-RPT-05 · Data freshness | US-RPT-01 (AC1–AC4) | — ¹ | — ² | UX-DSH-04 |
| RPT-06 | MUST | FR-RPT-06 · Locale-aware reporting | US-RPT-02 (AC1–AC4) | — ¹ | — ² | UX-L10N-03, UX-TYP-03 |
| RPT-07 | LATER | — deferred (03 §18) | — | — | — | — |

### 3.11 IAM — Identity & access

| PRD | Pri | Functional requirement | User story · AC | Permission(s) | Workflow | UI/UX |
|---|---|---|---|---|---|---|
| IAM-01 | MUST | FR-IAM-01 · Invite user | US-ORG-01 (AC1–AC5)<br>US-IAM-01 (AC1–AC4) | `tenant.user.invite`, `tenant.user.role_assign` | W03 | UX-FRM-01, UX-TBL-01 |
| IAM-02 | MUST | FR-IAM-02 · Accept invitation | US-IAM-01 (AC1–AC4) | — ¹ | W03 | UX-SEC-01 |
| IAM-03 | MUST | FR-IAM-03 · Scoped role assignment | US-IAM-02 (AC1–AC5)<br>US-SEC-01 (AC1–AC5) | `tenant.user.role_assign`, `tenant.owner.manage` | W03 | UX-TBL-01, UX-FRM-01 |
| IAM-04 | MUST | FR-IAM-04 · Predefined system roles | US-IAM-02 (AC1–AC5) | `tenant.user.role_assign` | W03 | UX-LAY-06 |
| IAM-05 | MUST | FR-IAM-05 · Disable membership | US-IAM-03 (AC1–AC4) | `tenant.user.disable` | W03 | UX-MOD-02 |
| IAM-06 | MUST | FR-IAM-06 · MFA requirement | US-IAM-04 (AC1–AC4) | `tenant.mfa.policy.manage` | W23 | UX-SEC-01, UX-SEC-02 |
| IAM-07 | MUST | FR-IAM-07 · Tenant switcher | US-IAM-05 (AC1–AC4) | — ¹ | W03 | UX-SEC-07, UX-LAY-03 |
| IAM-08 | MUST | FR-IAM-08 · Approval limits per role | US-ORG-03 (AC1–AC6)<br>US-PUR-03 (AC1–AC5) | `tenant.approval_matrix.manage` | W06 | UX-APR-05 |
| IAM-09 | MUST | FR-IAM-09 · Password reset | US-IAM-06 (AC1–AC4) | — ¹ | W23 | UX-SEC-01 |
| IAM-10 | MUST | FR-IAM-10 · User language preference | US-IAM-07 (AC1–AC5) | — ¹ | — ² | UX-L10N-04 |
| IAM-11 | LATER | — deferred (03 §18) | — | — | — | — |
| IAM-12 | LATER | — deferred (03 §18) | — | — | — | — |

### 3.12 MFA — MFA recovery & reset

| PRD | Pri | Functional requirement | User story · AC | Permission(s) | Workflow | UI/UX |
|---|---|---|---|---|---|---|
| MFA-01 | MUST | FR-MFA-01 · Enrollment with recovery codes | US-MFA-01 (AC1–AC4) | — ¹ | W23 | UX-SEC-01, UX-SEC-02 |
| MFA-02 | MUST | FR-MFA-02 · Self-service recovery | US-MFA-02 (AC1–AC4) | — ¹ | W23 | UX-SEC-01, UX-SEC-02 |
| MFA-03 | MUST | FR-MFA-03 · Path T tenant-assisted reset | US-MFA-03 (AC1–AC5) | `tenant.mfa_reset.execute` | W23 | UX-SEC-03, UX-MOD-04 |
| MFA-04 | MUST | FR-MFA-04 · Path P mandatory for privileged / multi-tenant | US-MFA-04 (AC1–AC5) | `platform.mfa_reset.initiate` | W23 | UX-SEC-03 |
| MFA-05 | MUST | FR-MFA-05 · Path P dual control | US-MFA-05 (AC1–AC5) | `platform.mfa_reset.initiate`, `platform.mfa_reset.approve` | W23 | UX-SEC-03, UX-APR-04 |
| MFA-06 | MUST | FR-MFA-06 · Identity verification record | US-MFA-03 (AC1–AC5)<br>US-MFA-05 (AC1–AC5) | — ¹ | W23 | UX-SEC-03 |
| MFA-07 | MUST | FR-MFA-07 · Reset effects | US-MFA-03 (AC1–AC5)<br>US-MFA-05 (AC1–AC5) | — ¹ | W23 | UX-SEC-01 |
| MFA-08 | MUST | FR-MFA-08 · Verified-channel notification | US-MFA-05 (AC1–AC5) | — ¹ | W23 | UX-SEC-01 |
| MFA-09 | MUST | FR-MFA-09 · Abuse controls | US-MFA-02 (AC1–AC4) | — ¹ | W23 | UX-FDB-03 |
| MFA-10 | MUST | FR-MFA-10 · MFA audit | US-MFA-05 (AC1–AC5) | `audit.view`, `platform.audit.view` | W23 | UX-DET-03 |

### 3.13 AUD — Audit

| PRD | Pri | Functional requirement | User story · AC | Permission(s) | Workflow | UI/UX |
|---|---|---|---|---|---|---|
| AUD-01 | MUST | FR-AUD-01 · Audited operations | US-AUD-01 (AC1–AC4) | — ¹ | all | UX-DET-03 |
| AUD-02 | MUST | FR-AUD-02 · Audit record content | US-AUD-01 (AC1–AC4) | — ¹ | all | UX-DET-03 |
| AUD-03 | MUST | FR-AUD-03 · Immutability | US-AUD-03 (AC1–AC4) | — ¹ | — ² | — ³ |
| AUD-04 | MUST | FR-AUD-04 · Audit views | US-AUD-01 (AC1–AC4) | `audit.view` | — ² | UX-DET-03, UX-TBL-07 |
| AUD-05 | MUST | FR-AUD-05 · Retention | US-AUD-03 (AC1–AC4) | `platform.tenant.configure` | — ² | — ³ |
| AUD-06 | MUST | FR-AUD-06 · Secrets never stored | US-AUD-02 (AC1–AC4) | — ¹ | all | — ³ |
| AUD-07 | MUST | FR-AUD-07 · Classification-driven redaction | US-AUD-01 (AC1–AC4) | `restricted_data.reveal`, `view_cost` | all | UX-FRM-09, UX-SEC-06 |
| AUD-08 | MUST | FR-AUD-08 · Allow-list, pre-persistence redaction | US-AUD-02 (AC1–AC4) | — ¹ | all | — ³ |
| AUD-09 | MUST | FR-AUD-09 · Secret scan | US-AUD-02 (AC1–AC4) | `platform.integrity.view` | — ² | — ³ |
| AUD-10 | MUST | FR-AUD-10 · Masked audit export | US-AUD-03 (AC1–AC4) | `audit.export` | — ² | UX-TBL-10 |

### 3.14 L10N — Localization

| PRD | Pri | Functional requirement | User story · AC | Permission(s) | Workflow | UI/UX |
|---|---|---|---|---|---|---|
| L10N-01 | MUST | FR-L10N-01 · Bilingual UI | US-IAM-07 (AC1–AC5) | — ¹ | — ² | UX-L10N-01, UX-L10N-02 |
| L10N-02 | MUST | FR-L10N-02 · Company locale and timezone | US-ORG-02 (AC1–AC7) | `tenant.org.manage` | W02 | UX-L10N-03 |
| L10N-03 | MUST | FR-L10N-03 · Language independent of formatting | US-IAM-07 (AC1–AC5) | — ¹ | — ² | UX-L10N-03, UX-L10N-04 |
| L10N-04 | MUST | FR-L10N-04 · UTC storage, company-timezone logic | US-CUS-02 (AC1–AC4) | — ¹ | all | UX-TYP-04 |
| L10N-05 | MUST | FR-L10N-05 · No hard-coded formats | US-IAM-07 (AC1–AC5) | — ¹ | — ² | UX-L10N-03, UX-TYP-03 |
| L10N-06 | MUST | FR-L10N-06 · Indonesian identity fields | US-ORG-02 (AC1–AC7) | — ¹ | W02 | UX-FRM-09 |
| L10N-07 | MUST | FR-L10N-07 · NPWP/NITKU separation | US-ORG-02 (AC1–AC7) | — ¹ | W02 | UX-FRM-09 |
| L10N-08 | MUST | FR-L10N-08 · Legacy NPWP | US-ORG-02 (AC1–AC7) | — ¹ | W02 | UX-FRM-09 |
| L10N-09 | MUST | FR-L10N-09 · Operational IDs are not tax IDs | US-ORG-02 (AC1–AC7) | — ¹ | W02 | UX-FRM-09 |

### 3.15 NOTIF — Notifications

| PRD | Pri | Functional requirement | User story · AC | Permission(s) | Workflow | UI/UX |
|---|---|---|---|---|---|---|
| NOTIF-01 | MUST | FR-NOTIF-01 · Invitation email | US-ORG-01 (AC1–AC5)<br>US-IAM-01 (AC1–AC4) | — ¹ | W01, W03 | UX-L10N-01 |
| NOTIF-02 | MUST | FR-NOTIF-02 · Approval notifications | US-PUR-03 (AC1–AC5) | — ¹ | W05, W06, W09, W13 | UX-APR-01 |
| NOTIF-03 | MUST | FR-NOTIF-03 · Export ready | US-ORG-05 (AC1–AC4)<br>US-RPT-03 (AC1–AC4) | — ¹ | — ² | UX-FDB-07 |
| NOTIF-04 | SHOULD | FR-NOTIF-04 · Reservation expired | US-SAL-06 (AC1–AC4) | — ¹ | W12 | UX-DSH-03 |
| NOTIF-05 | MUST | FR-NOTIF-05 · Backorder stock available | US-SAL-04 (AC1–AC4) | — ¹ | W12 | UX-DSH-03 |
| NOTIF-06 | MUST | FR-NOTIF-06 · Security notifications | US-IAM-06 (AC1–AC4)<br>US-MFA-02 (AC1–AC4)<br>US-MFA-05 (AC1–AC5) | — ¹ | W23 | UX-SEC-01 |
| NOTIF-07 | MUST | FR-NOTIF-07 · Support access notifications | US-SEC-02 (AC1–AC4) | — ¹ | W24 | UX-SEC-05 |

### 3.16 NFR — Non-functional requirements

NFRs are verified by the test specifications in 03 §17. A story is shown where one exists. The UI/UX cell names the design requirement through which the NFR is visible to users; — ³ means the NFR is purely technical. NFRs have no workflow of their own: they constrain every workflow in 06.

| PRD | Verification spec | Verification method | User story · AC | Permission | UI/UX |
|---|---|---|---|---|---|
| NFR-SEC-01 | FR-NFR-SEC-01 | Isolation test suite per resource type (05 §7 BT-01/02/07) | US-SEC-01 (AC1–AC5) | — ¹ | UX-SEC-07 |
| NFR-SEC-02 | FR-NFR-SEC-02 | Deny-by-default test: every endpoint without grant → denied | — (test spec) | — ¹ | UX-LAY-06 (hides; not the control) ³ |
| NFR-SEC-03 | FR-NFR-SEC-03 | IDOR suite per scope level (BT-01…05) | US-SEC-01 (AC1–AC5) | — ¹ | — ³ |
| NFR-SEC-04 | FR-NFR-SEC-04 | Auth tests: hashing, breached-password check, throttling, MFA | — (test spec) | — ¹ | UX-SEC-01, UX-SEC-02 |
| NFR-SEC-05 | FR-NFR-SEC-05 | Session revocation tests (disable, password change, MFA reset) | — (test spec) | — ¹ | UX-SEC-01 |
| NFR-SEC-06 | FR-NFR-SEC-06 | Validation/encoding tests; fuzzing of inputs | — (test spec) | — ¹ | UX-FDB-01, UX-FDB-02 |
| NFR-SEC-07 | FR-NFR-SEC-07 | Rate-limit tests on auth, MFA, exports | — (test spec) | — ¹ | UX-SEC-01 |
| NFR-SEC-08 | FR-NFR-SEC-08 | Secret scanning of repo, bundles, logs | — (test spec) | — ¹ | — ³ |
| NFR-SEC-09 | FR-NFR-SEC-09 | Configuration review: TLS, at-rest encryption | — (test spec) | — ¹ | — ³ |
| NFR-SEC-10 | FR-NFR-SEC-10 | OWASP ASVS L2 checklist at P4 | — (test spec) | — ¹ | — ³ |
| NFR-SEC-11 | FR-NFR-SEC-11 | Field classification catalog + masking tests | — (test spec) | — ¹ | UX-SEC-06, UX-FRM-09 |
| NFR-REL-01 | FR-NFR-REL-01 | Atomicity and concurrency tests (parallel postings) | — (test spec) | — ¹ | UX-FDB-03 |
| NFR-REL-02 | FR-NFR-REL-02 | Idempotent replay tests | — (test spec) | — ¹ | UX-FDB-03, UX-FDB-05 |
| NFR-REL-03 | FR-NFR-REL-03 | Job retry tests (duplicate delivery) | — (test spec) | — ¹ | UX-FDB-07 |
| NFR-REL-04 | FR-NFR-REL-04 | Daily integrity job: qty, valuation replay (VAL-15), AR/AP, secret scan | — (test spec) | — ¹ | UX-DSH-05 (control widgets) |
| NFR-REL-05 | FR-NFR-REL-05 | Documented backup/restore + restore drill at P4 | — (test spec) | — ¹ | — ³ |
| NFR-REL-06 | FR-NFR-REL-06 | Status-transition history assertions | — (test spec) | — ¹ | UX-DET-02, UX-DET-03 |
| NFR-PERF-01 | FR-NFR-PERF-01 | Review: no unbounded list; tests for paging | — (test spec) | — ¹ | UX-TBL-01 |
| NFR-PERF-02 | FR-NFR-PERF-02 | Query plan review at design (09) | — (test spec) | — ¹ | — ³ |
| NFR-PERF-03 | FR-NFR-PERF-03 | Heavy operations implemented as jobs | — (test spec) | — ¹ | UX-FDB-07 |
| NFR-PERF-04 | FR-NFR-PERF-04 | Multi-instance load test | — (test spec) | — ¹ | — ³ |
| NFR-PERF-05 | FR-NFR-PERF-05 | Reporting path isolated; freshness shown | — (test spec) | — ¹ | UX-DSH-04 |
| NFR-PERF-06 | FR-NFR-PERF-06 | Archive strategy at design (09) | — (test spec) | — ¹ | — ³ |
| NFR-PERF-07 | FR-NFR-PERF-07 | Per-tenant quota tests | — (test spec) | — ¹ | UX-FDB-03 |
| NFR-USA-01 | FR-NFR-USA-01 | Responsive checks at 360/768/1280/1920 | — (test spec) | — ¹ | UX-RSP-01…05 |
| NFR-USA-02 | FR-NFR-USA-02 | Design conformance checklist | — (test spec) | — ¹ | UX-PRN-01…05, UX-CHK-01…12 |
| NFR-USA-03 | FR-NFR-USA-03 | Message review in EN and ID | — (test spec) | — ¹ | UX-L10N-01…04, UX-FDB-01…03 |
| NFR-USA-04 | FR-NFR-USA-04 | WCAG 2.2 AA audit | — (test spec) | — ¹ | UX-A11Y-01…07 |
| NFR-USA-05 | FR-NFR-USA-05 | Navigation per role test | — (test spec) | — ¹ | UX-LAY-06 |
| NFR-USA-06 | FR-NFR-USA-06 | Task step count benchmarks (receive, pick, approve) | — (test spec) | — ¹ | UX-FRM-03, UX-RSP-04 |
| NFR-MNT-01 | FR-NFR-MNT-01 | Log format + redaction tests | — (test spec) | — ¹ | — ³ |
| NFR-MNT-02 | FR-NFR-MNT-02 | Alert rules for jobs/integrity | — (test spec) | — ¹ | — ³ |
| NFR-MNT-03 | FR-NFR-MNT-03 | Feature-flag mechanism present | — (test spec) | — ¹ | — ³ |
| NFR-MNT-04 | FR-NFR-MNT-04 | Versioned migrations | — (test spec) | — ¹ | — ³ |
| NFR-MNT-05 | FR-NFR-MNT-05 | API versioning | — (test spec) | — ¹ | — ³ |
| NFR-MNT-06 | FR-NFR-MNT-06 | Test pyramid coverage report | — (test spec) | — ¹ | — ³ |

## 4. Explicit reasons for missing components

### 4.1 ¹ FRs with no permission code of their own

| FR | Reason |
|---|---|
| FR-INV-01 | Ledger entries are created only as a side effect of posting a source document; the source document's permission applies (05 SY-01). No direct create/edit/delete exists. |
| FR-INV-10 | Validation rule evaluated inside every stock-out posting; it is not a user action, so it has no permission of its own. |
| FR-WHS-07 | Presentation variant of FR-WHS-01…06; uses the same permissions as those FRs. |
| FR-WHS-08 | System-enforced posting block while a count is open; starting and closing the count is governed by FR-INV-05 permissions. |
| FR-PUR-05 | Validation rule inside goods receipt (FR-WHS-01, `inventory.receipt.post`); no separate action. |
| FR-FIN-09 | Validation rule inside credit/debit note issue (FR-FIN-06/07, `credit_note.issue`, `debit_note.issue`); no separate action. |
| FR-RPT-05 | Freshness indicator is a display property of every report; it inherits the report permission. |
| FR-RPT-06 | Locale formatting of reports; a presentation rule with no access decision. |
| FR-IAM-02 | The invitee has no membership yet; authority comes from holding a valid, unexpired invitation plus authentication (FR-IAM-01 governs who may invite). |
| FR-IAM-07 | Switching context is limited by existing membership and scope; no extra grant would add value. |
| FR-IAM-09 | Unauthenticated password-reset flow; authority is possession of a single-use, time-limited link. |
| FR-IAM-10 | Self-service preference on the user's own profile. |
| FR-MFA-01 | Self-service enrolment on the user's own account. |
| FR-MFA-02 | Self-service recovery-code use on the user's own account. |
| FR-MFA-06 | Identity verification step inside the reset paths; uses the permission of the path being executed (`tenant.mfa_reset.execute` or `platform.mfa_reset.*`). |
| FR-MFA-07 | Session revocation is a system effect of an authorized reset; no actor triggers it separately. |
| FR-MFA-08 | Notification is a system effect; no actor triggers it. |
| FR-MFA-09 | Rate limiting and lockout are system controls applied to every caller. |
| FR-AUD-01 | Audit writing is performed by the system for every audited action; no user may enable or disable it. |
| FR-AUD-02 | Defines audit record content; a system rule. |
| FR-AUD-03 | Immutability by design: **no permission exists** to edit or delete audit records, for any role including PSA. |
| FR-AUD-06 | Data-handling rule (forbidden fields never stored); there is nothing to authorize. |
| FR-AUD-08 | Masking rule applied at write time; there is nothing to authorize. |
| FR-L10N-01 | Language choice is a presentation preference. |
| FR-L10N-03 | Number/currency formatting; presentation rule. |
| FR-L10N-04 | Date/time display in the company timezone; presentation rule. |
| FR-L10N-05 | Storage in UTC; system rule. |
| FR-L10N-06 | Fields are edited with the owning entity's manage permission (`tenant.org.manage` for company identifiers, `customer.manage`, `supplier.manage`); no separate grant. |
| FR-L10N-07 | Validation of identifier formats; a system rule inside the owning form. |
| FR-L10N-08 | Translation of system messages; presentation rule. |
| FR-L10N-09 | Company timezone used for date boundaries; system rule. |
| FR-NOTIF-01 | Notifications are sent by the system; recipients are derived from the permissions of the underlying task (e.g., approvers). |
| FR-NOTIF-02 | System-generated; recipients derived from the task's permission. |
| FR-NOTIF-03 | Delivery to the requester only; authority is ownership of the job. |
| FR-NOTIF-04 | System-generated. |
| FR-NOTIF-05 | System-generated. |
| FR-NOTIF-06 | System-generated. |
| FR-NOTIF-07 | System-generated. |
| All NFRs | Quality attributes verified by tests; they are not user actions. NFR-SEC-02 (deny by default) is the rule that **all** permission codes in 05 implement. |

### 4.2 ² FRs with no workflow in 06

| FR | Reason |
|---|---|
| FR-RPT-01 | No multi-step business process: read-only aggregation of posted data; no state changes. |
| FR-RPT-02 | No multi-step business process: read-only filtering of a report. |
| FR-RPT-03 | No multi-step business process: a background job with its own job states (queued, running, ready, expired), specified in the FR; no business document. |
| FR-RPT-04 | No multi-step business process: single-step save of a personal report view. |
| FR-RPT-05 | No multi-step business process: display property ("as of" timestamp) of every report. |
| FR-RPT-06 | No multi-step business process: presentation rule for report formatting. |
| FR-IAM-10 | No multi-step business process: single-step personal preference. |
| FR-AUD-03 | No multi-step business process: storage property; audit records have no lifecycle. |
| FR-AUD-04 | No multi-step business process: read-only viewing of audit records. |
| FR-AUD-05 | No multi-step business process: platform retention configuration. |
| FR-AUD-09 | No multi-step business process: automated CI check and daily integrity job. |
| FR-AUD-10 | No multi-step business process: export job governed by the same job model as FR-RPT-03. |
| FR-L10N-01 | No multi-step business process: presentation (language selection). |
| FR-L10N-03 | No multi-step business process: presentation rule (language and number formatting are independent). |
| FR-L10N-05 | No multi-step business process: engineering rule (no hard-coded formats). |
| FR-NOTIF-03 | No multi-step business process: single delivery event when an export finishes. |

### 4.3 ³ FRs with no UI

| FR | Reason |
|---|---|
| FR-AUD-03 | No UI: no edit/delete affordance exists. |
| FR-AUD-05 | No UI in MVP: platform setting. |
| FR-AUD-06 | No UI: data-handling rule. |
| FR-AUD-08 | No UI: data-handling rule. |
| FR-AUD-09 | No UI: results visible in integrity report, FR-RPT-01 control widgets. |
| NFR-SEC-02/03 | Deny-by-default and IDOR protection are server-side controls. Hiding actions in the UI (UX-LAY-06) is a convenience, never the control. |
| NFR-SEC-08/09/10, NFR-REL-05, NFR-PERF-02/04/06 | Engineering and operations properties (secret scanning, transport and storage encryption, ASVS review, backup/restore, query plans, horizontal scaling, archiving) with no end-user surface. |
| NFR-MNT-01…06 | Maintainability concerns (logging, alerting, feature flags, migrations, API versioning, test coverage) have no end-user UI. |

### 4.4 Requirements without a dedicated user story

Every functional requirement is covered by at least one story. Requirements below have no story **of their own**, for the reason given:

| Requirement | Reason | Verified by |
|---|---|---|
| NFR-SEC-02 | Quality attribute verified by a test specification, not a user story. Any user-visible effect is covered by the stories of the related FRs | FR-NFR-SEC-02 test spec (03 §17) |
| NFR-SEC-04 | Quality attribute verified by a test specification, not a user story. Any user-visible effect is covered by the stories of the related FRs | FR-NFR-SEC-04 test spec (03 §17) |
| NFR-SEC-05 | Quality attribute verified by a test specification, not a user story. Any user-visible effect is covered by the stories of the related FRs | FR-NFR-SEC-05 test spec (03 §17) |
| NFR-SEC-06 | Quality attribute verified by a test specification, not a user story. Any user-visible effect is covered by the stories of the related FRs | FR-NFR-SEC-06 test spec (03 §17) |
| NFR-SEC-07 | Quality attribute verified by a test specification, not a user story. Any user-visible effect is covered by the stories of the related FRs | FR-NFR-SEC-07 test spec (03 §17) |
| NFR-SEC-08 | Quality attribute verified by a test specification, not a user story. Any user-visible effect is covered by the stories of the related FRs | FR-NFR-SEC-08 test spec (03 §17) |
| NFR-SEC-09 | Quality attribute verified by a test specification, not a user story. Any user-visible effect is covered by the stories of the related FRs | FR-NFR-SEC-09 test spec (03 §17) |
| NFR-SEC-10 | Quality attribute verified by a test specification, not a user story. Any user-visible effect is covered by the stories of the related FRs | FR-NFR-SEC-10 test spec (03 §17) |
| NFR-SEC-11 | Quality attribute verified by a test specification, not a user story. Any user-visible effect is covered by the stories of the related FRs | FR-NFR-SEC-11 test spec (03 §17) |
| NFR-REL-01 | Quality attribute verified by a test specification, not a user story. Any user-visible effect is covered by the stories of the related FRs | FR-NFR-REL-01 test spec (03 §17) |
| NFR-REL-02 | Quality attribute verified by a test specification, not a user story. Any user-visible effect is covered by the stories of the related FRs | FR-NFR-REL-02 test spec (03 §17) |
| NFR-REL-03 | Quality attribute verified by a test specification, not a user story. Any user-visible effect is covered by the stories of the related FRs | FR-NFR-REL-03 test spec (03 §17) |
| NFR-REL-04 | Quality attribute verified by a test specification, not a user story. Any user-visible effect is covered by the stories of the related FRs | FR-NFR-REL-04 test spec (03 §17) |
| NFR-REL-05 | Quality attribute verified by a test specification, not a user story. Any user-visible effect is covered by the stories of the related FRs | FR-NFR-REL-05 test spec (03 §17) |
| NFR-REL-06 | Quality attribute verified by a test specification, not a user story. Any user-visible effect is covered by the stories of the related FRs | FR-NFR-REL-06 test spec (03 §17) |
| NFR-PERF-01 | Quality attribute verified by a test specification, not a user story. Any user-visible effect is covered by the stories of the related FRs | FR-NFR-PERF-01 test spec (03 §17) |
| NFR-PERF-02 | Quality attribute verified by a test specification, not a user story. Any user-visible effect is covered by the stories of the related FRs | FR-NFR-PERF-02 test spec (03 §17) |
| NFR-PERF-03 | Quality attribute verified by a test specification, not a user story. Any user-visible effect is covered by the stories of the related FRs | FR-NFR-PERF-03 test spec (03 §17) |
| NFR-PERF-04 | Quality attribute verified by a test specification, not a user story. Any user-visible effect is covered by the stories of the related FRs | FR-NFR-PERF-04 test spec (03 §17) |
| NFR-PERF-05 | Quality attribute verified by a test specification, not a user story. Any user-visible effect is covered by the stories of the related FRs | FR-NFR-PERF-05 test spec (03 §17) |
| NFR-PERF-06 | Quality attribute verified by a test specification, not a user story. Any user-visible effect is covered by the stories of the related FRs | FR-NFR-PERF-06 test spec (03 §17) |
| NFR-PERF-07 | Quality attribute verified by a test specification, not a user story. Any user-visible effect is covered by the stories of the related FRs | FR-NFR-PERF-07 test spec (03 §17) |
| NFR-USA-01 | Quality attribute verified by a test specification, not a user story. Any user-visible effect is covered by the stories of the related FRs | FR-NFR-USA-01 test spec (03 §17) |
| NFR-USA-02 | Quality attribute verified by a test specification, not a user story. Any user-visible effect is covered by the stories of the related FRs | FR-NFR-USA-02 test spec (03 §17) |
| NFR-USA-03 | Quality attribute verified by a test specification, not a user story. Any user-visible effect is covered by the stories of the related FRs | FR-NFR-USA-03 test spec (03 §17) |
| NFR-USA-04 | Quality attribute verified by a test specification, not a user story. Any user-visible effect is covered by the stories of the related FRs | FR-NFR-USA-04 test spec (03 §17) |
| NFR-USA-05 | Quality attribute verified by a test specification, not a user story. Any user-visible effect is covered by the stories of the related FRs | FR-NFR-USA-05 test spec (03 §17) |
| NFR-USA-06 | Quality attribute verified by a test specification, not a user story. Any user-visible effect is covered by the stories of the related FRs | FR-NFR-USA-06 test spec (03 §17) |
| NFR-MNT-01 | Quality attribute verified by a test specification, not a user story. Any user-visible effect is covered by the stories of the related FRs | FR-NFR-MNT-01 test spec (03 §17) |
| NFR-MNT-02 | Quality attribute verified by a test specification, not a user story. Any user-visible effect is covered by the stories of the related FRs | FR-NFR-MNT-02 test spec (03 §17) |
| NFR-MNT-03 | Quality attribute verified by a test specification, not a user story. Any user-visible effect is covered by the stories of the related FRs | FR-NFR-MNT-03 test spec (03 §17) |
| NFR-MNT-04 | Quality attribute verified by a test specification, not a user story. Any user-visible effect is covered by the stories of the related FRs | FR-NFR-MNT-04 test spec (03 §17) |
| NFR-MNT-05 | Quality attribute verified by a test specification, not a user story. Any user-visible effect is covered by the stories of the related FRs | FR-NFR-MNT-05 test spec (03 §17) |
| NFR-MNT-06 | Quality attribute verified by a test specification, not a user story. Any user-visible effect is covered by the stories of the related FRs | FR-NFR-MNT-06 test spec (03 §17) |
| ORG-08 | LATER: out of MVP scope | — |
| MDM-11 | LATER: out of MVP scope | — |
| INV-11 | LATER: out of MVP scope | — |
| SAL-10 | LATER: out of MVP scope | — |
| FIN-15 | LATER: out of MVP scope | — |
| RPT-07 | LATER: out of MVP scope | — |
| IAM-11 | LATER: out of MVP scope | — |
| IAM-12 | LATER: out of MVP scope | — |

### 4.5 API component

No requirement is traced to an API endpoint, because API specification is Deliverable 10 and has not been authorized. Every FR states its inputs, outputs, validation, exception codes (03 §2) and authorization. Together these form the testable contract a future API must satisfy. This is a deliberate gap, not an omission.

## 5. Deferred (LATER) requirements

| PRD | Status | Note |
|---|---|---|
| ORG-08 | Deferred | Not specified in 03–07. Anything the MVP must already allow for (e.g., data model headroom) is noted in 03 §18. |
| MDM-11 | Deferred | Not specified in 03–07. Anything the MVP must already allow for (e.g., data model headroom) is noted in 03 §18. |
| INV-11 | Deferred | Not specified in 03–07. Anything the MVP must already allow for (e.g., data model headroom) is noted in 03 §18. |
| SAL-10 | Deferred | Not specified in 03–07. Anything the MVP must already allow for (e.g., data model headroom) is noted in 03 §18. |
| FIN-15 | Deferred | Not specified in 03–07. Anything the MVP must already allow for (e.g., data model headroom) is noted in 03 §18. |
| RPT-07 | Deferred | Not specified in 03–07. Anything the MVP must already allow for (e.g., data model headroom) is noted in 03 §18. |
| IAM-11 | Deferred | Not specified in 03–07. Anything the MVP must already allow for (e.g., data model headroom) is noted in 03 §18. |
| IAM-12 | Deferred | Not specified in 03–07. Anything the MVP must already allow for (e.g., data model headroom) is noted in 03 §18. |

## 6. Business-rule traceability

Each business, valuation and tax rule in the PRD is mapped to the FRs that enforce it, the stories whose acceptance criteria test it, and the workflows that show it. References are found by matching the rule ID in each document.

SD-xx are the standard behaviors in 03 §1, which **every** FR inherits. A rule realized by an SD row is therefore enforced platform-wide.

| Rule | Standard behavior | FRs | Stories | Workflows |
|---|---|---|---|---|
| BR-APR-01 | SD-10 | FR-ORG-05, FR-PUR-01, FR-PUR-03, FR-SAL-03, FR-FIN-03, FR-NOTIF-02 | US-ORG-03, US-PUR-03 | — |
| BR-APR-02 | SD-10 | FR-PUR-01, FR-PUR-03, FR-SAL-03, FR-IAM-08 | US-PUR-03 | — |
| BR-APR-03 | SD-10 | FR-PUR-01, FR-PUR-03, FR-SAL-03 | US-PUR-03 | — |
| BR-APR-04 | SD-10 | FR-PUR-01, FR-PUR-03, FR-SAL-03 | US-PUR-03 | — |
| BR-APR-05 | SD-10 | FR-PUR-01, FR-PUR-03, FR-PUR-04, FR-SAL-03 | US-PUR-03 | — |
| BR-AUD-01 | — | FR-AUD-01 | — | — |
| BR-FIN-01 | — | FR-FIN-02, FR-FIN-03 | US-FIN-02 | — |
| BR-FIN-02 | — | FR-SUP-04, FR-CUS-02, FR-CUS-03, FR-FIN-02, FR-FIN-03, FR-FIN-08, FR-FIN-11, FR-FIN-13 | US-FIN-02 | W-ALLOC |
| BR-FIN-03 | — | FR-FIN-02, FR-FIN-03, FR-FIN-04 | US-FIN-04 | — |
| BR-FIN-04 | — | FR-FIN-05 | US-FIN-05 | — |
| BR-FIN-05 | SD-09 | FR-FIN-12 | — | W-VAL |
| BR-FIN-06 | — | FR-PUR-08, FR-SAL-09, FR-FIN-06, FR-FIN-07, FR-FIN-09 | — | — |
| BR-FIN-07 | — | FR-FIN-08 | US-FIN-07 | — |
| BR-FIN-08 | — | FR-PUR-07, FR-FIN-01, FR-FIN-02 | — | — |
| BR-INV-01 | — | FR-MDM-02, FR-INV-01 | US-INV-02 | — |
| BR-INV-02 | — | FR-MDM-07, FR-INV-01 | US-INV-03 | — |
| BR-INV-03 | — | FR-INV-01, FR-INV-03, FR-INV-10 | — | — |
| BR-INV-04 | — | FR-INV-02, FR-WHS-03, FR-SAL-04 | — | — |
| BR-INV-05 | — | FR-INV-01, FR-WHS-01, FR-WHS-05 | US-WHS-03 | — |
| BR-INV-06 | — | FR-INV-02, FR-WHS-02 | US-WHS-02 | — |
| BR-INV-07 | SD-07 | FR-SAL-04 | US-INV-05 | — |
| BR-INV-08 | — | FR-WHS-02 | US-WHS-02 | — |
| BR-INV-09 | — | FR-INV-07 | — | — |
| BR-INV-10 | — | FR-ORG-02, FR-INV-02, FR-WHS-06 | US-WHS-04 | — |
| BR-INV-11 | — | FR-INV-03, FR-INV-04, FR-INV-06, FR-WHS-01, FR-WHS-05, FR-WHS-06, FR-PUR-08, FR-SAL-09 | US-INV-01 | W-VAL |
| BR-INV-12 | — | FR-INV-03, FR-INV-04, FR-INV-05, FR-INV-07, FR-WHS-01, FR-WHS-02, FR-WHS-05, FR-WHS-06, FR-PUR-08, FR-SAL-09 | US-INV-04 | W-VAL |
| BR-PUR-01 | — | FR-SUP-02, FR-SUP-03, FR-PUR-03 | — | — |
| BR-PUR-02 | — | FR-WHS-01, FR-PUR-03 | — | — |
| BR-PUR-03 | — | FR-WHS-01, FR-PUR-05 | — | — |
| BR-PUR-04 | — | FR-PUR-02, FR-PUR-07 | — | — |
| BR-PUR-05 | — | FR-PUR-07 | — | — |
| BR-REL-01 | SD-08 | — | — | — |
| BR-REL-02 | SD-06 | — | — | — |
| BR-REL-03 | SD-03 | — | — | — |
| BR-SAL-01 | — | FR-SAL-01 | — | — |
| BR-SAL-02 | — | FR-MDM-04, FR-SAL-01, FR-SAL-02 | US-MDM-03, US-SAL-01 | — |
| BR-SAL-03 | — | FR-MDM-04, FR-SAL-02 | US-MDM-03, US-SAL-01 | — |
| BR-SAL-04 | — | FR-SAL-04, FR-SAL-05 | US-SAL-03 | — |
| BR-SAL-05 | — | FR-SAL-06 | US-SAL-05 | — |
| BR-SAL-06 | — | FR-FIN-01, FR-FIN-02, FR-FIN-06, FR-FIN-08 | — | — |
| BR-SAL-07 | — | FR-WHS-05, FR-SAL-08, FR-FIN-01 | — | — |
| BR-TAX-01 | — | FR-MDM-05, FR-FIN-14 | US-MDM-02 | — |
| BR-TAX-02 | — | FR-MDM-05, FR-FIN-14 | US-MDM-02 | — |
| BR-TAX-03 | — | FR-MDM-05, FR-PUR-03, FR-SAL-01, FR-FIN-14 | US-MDM-02 | — |
| BR-TAX-04 | — | FR-MDM-05, FR-FIN-14 | US-MDM-02 | — |
| BR-TAX-05 | — | FR-MDM-05, FR-FIN-14 | US-MDM-02 | — |
| BR-TAX-06 | — | FR-PUR-07, FR-FIN-01, FR-FIN-06, FR-FIN-14 | US-FIN-06 | — |
| BR-TAX-07 | — | FR-SAL-01, FR-FIN-01, FR-FIN-14 | — | — |
| BR-TAX-08 | — | FR-FIN-01, FR-FIN-14 | — | — |
| BR-TAX-09 | — | FR-ORG-03, FR-FIN-01, FR-FIN-14 | — | — |
| BR-TAX-10 | — | FR-PUR-07, FR-FIN-01, FR-FIN-14 | US-FIN-01, US-FIN-12 | — |
| BR-TAX-11 | — | FR-PUR-07, FR-FIN-01, FR-FIN-06, FR-FIN-14 | US-FIN-12 | — |
| BR-TAX-12 | — | FR-FIN-14 | — | — |
| BR-TEN-01 | SD-14 | FR-ORG-01 | US-SEC-01 | — |
| BR-TEN-02 | SD-01 | FR-IAM-07 | US-SEC-01 | — |
| BR-TEN-03 | SD-01 | — | US-SEC-01 | — |
| BR-TEN-04 | — | FR-ORG-02, FR-MDM-03, FR-SUP-02 | US-SEC-01 | — |
| BR-TEN-05 | SD-02 | FR-ORG-04 | US-SEC-01 | — |
| BR-TEN-06 | SD-01 | — | US-SEC-01 | — |
| BR-TEN-07 | SD-02 | FR-ORG-01, FR-TEN-07, FR-NOTIF-07 | US-ORG-01 | — |
| BR-TEN-08 | — | FR-ORG-02, FR-ORG-07 | — | — |
| BR-TEN-09 | — | FR-ORG-02, FR-IAM-03 | — | — |
| VAL-01 | — | FR-INV-01, FR-INV-07 | — | — |
| VAL-02 | — | FR-INV-01, FR-INV-07 | — | — |
| VAL-03 | — | FR-MDM-10, FR-INV-01, FR-INV-07 | — | — |
| VAL-04 | — | FR-INV-01, FR-INV-03, FR-INV-07 | US-INV-02 | — |
| VAL-05 | — | FR-INV-01, FR-INV-07 | — | — |
| VAL-05a | — | FR-INV-01, FR-INV-07, FR-L10N-04 | — | — |
| VAL-05b | — | FR-INV-01, FR-INV-05, FR-INV-07, FR-WHS-06 | US-INV-04 | W-VAL, W17 |
| VAL-05c | — | FR-INV-01, FR-INV-07 | — | — |
| VAL-05d | — | FR-INV-01, FR-INV-07 | — | — |
| VAL-05e | SD-08 | FR-INV-01, FR-INV-07 | US-INV-04 | — |
| VAL-06 | — | FR-INV-01, FR-INV-07 | — | — |
| VAL-07 | — | FR-INV-01, FR-INV-07, FR-WHS-01 | — | — |
| VAL-08 | — | FR-INV-01, FR-INV-07 | US-INV-09 | — |
| VAL-09 | — | FR-INV-01, FR-INV-07, FR-WHS-05 | US-INV-09 | — |
| VAL-10 | — | FR-INV-01, FR-INV-07, FR-WHS-01 | US-INV-09 | — |
| VAL-11 | — | FR-INV-01, FR-INV-07 | US-INV-09 | — |
| VAL-12 | — | FR-INV-01, FR-INV-07, FR-INV-08 | — | — |
| VAL-13 | — | FR-INV-01, FR-INV-07, FR-INV-08 | US-INV-06 | W-VAL |
| VAL-14 | — | FR-INV-01, FR-INV-07, FR-INV-08 | US-INV-06 | — |
| VAL-15 | — | FR-INV-01, FR-INV-07 | US-INV-05 | W-VAL |

### 6.1 Rules not cited by ID in any FR

None. Every rule is cited by at least one FR.

## 7. Reverse checks

| Check | Result |
|---|---|
| Stories whose Related FR IDs all exist | 77 / 77 |
| Workflows referenced by ≥ 1 FR | 27 / 29 (not referenced: W-O2C, W-P2P) |
| Permission codes in 05 referenced by ≥ 1 FR | 105 / 105 |
| UX IDs in 07 referenced by ≥ 1 FR | 56 / 124 |

**W-P2P and W-O2C** are end-to-end overview diagrams. They compose W05–W09 and W20–W22 (procure-to-pay) and W12–W16, W19, W21 and W22 (order-to-cash), so FRs cite the detailed workflows instead of the overviews.

**UX IDs not cited by any FR (68).** These are design-system-level rules: tokens, typography, accessibility, theming, layout and charts. They apply to every screen and are verified by the UX checklist UX-CHK-01…12 (07), not by a single FR.

## 8. Validation result

- 0 undefined FR, UX, workflow or permission references across 03–07.
- 0 in-scope PRD requirements without a functional requirement or NFR verification spec.
- 0 functional requirements without a user story.
- Every story has positive, negative, edge and authorization acceptance criteria.
- Every missing permission, workflow, UI or story link has a documented reason (§4).
- The matrix is reproducible: it was generated from the documents, so any future edit to 02–07 can be re-checked the same way.
