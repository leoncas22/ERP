# STOCKWISE — 05 Role & Permission Matrix

| Field | Value |
|---|---|
| Document | 05 — Role & Permission Matrix |
| Version | **1.3 — v1.2 APPROVED, v1.3 awaits approval** (Approved by PO 2026-12-16; v1.1 records the PO decisions on A-22…A-24, OI-05-1, OI-05-2 and stock-count variance posting; **v1.2, PO change of 2026-12-24:** only an Owner can remove `TA` from another person, footnote ³; **v1.3, proposed 2026-12-24 with P0.5e:** new permission `platform.identity.email_change` for PSA, needed by Q-12, §3 and §4.1) |
| Date | 2026-12-16 |
| Baseline | [PRD v1.2](02-prd.md) (approved) |
| Related | [03 FRS](03-functional-requirements.md) · [04 User Stories](04-user-stories-acceptance-criteria.md) · [06 Workflows](06-business-process-workflows.md) · [Traceability](traceability-matrix.md) |

---

## 1. Authorization model

### 1.1 Principles
| ID | Principle | PRD source |
|---|---|---|
| AZ-01 | **Deny by default.** An action is allowed only if an explicit grant exists; absence of a grant is a denial. | NFR-SEC-02 |
| AZ-02 | **Permission ≠ scope.** A *permission* says what action; a *scope* says on which organizational unit. Access = permission ∩ scope. | §3, IAM-03 |
| AZ-03 | **Role assignment** = (membership, predefined role, scope). A user may hold several; the effective right for a request is the union of assignments **whose scope covers the target record**. | IAM-03 |
| AZ-04 | **Server-side only.** The client may hide UI for usability, but every check runs in the backend on every request and background job. | NFR-SEC-02 |
| AZ-05 | **IDs are selectors, not proof.** Tenant/company/branch/warehouse IDs in a request are validated against assignments; out-of-scope targets return the same *not found* as missing records. | BR-TEN-02, BR-TEN-06 |
| AZ-06 | **Predefined roles only (MVP).** No tenant-defined roles; permission codes are discrete so custom roles can be added later without redesign. | D-07, IAM-04, IAM-11 |
| AZ-07 | **Tenant state overrides grants.** In a SUSPENDED tenant all *write* permissions are denied for everyone; only read and `tenant.data_export` remain for Owner/Admin. | D-14, BR-TEN-05 |
| AZ-08 | **Segregation of duties** overrides grants: no self-approval; one person cannot approve two levels of the same document; nobody resets their own MFA through an assisted path. | BR-APR-03, MFA-06 |
| AZ-09 | **Platform roles hold no tenant business-data permissions.** Access to tenant data only through an approved support session (read-only by default, ≤ 24 h). | BR-TEN-07, D-11 |
| AZ-10 | **No self-role assignment.** No actor, including a Tenant Owner, may add, change or remove a role assignment or scope on their own membership (`SELF_ROLE_ASSIGNMENT_PROHIBITED`). Users may still manage their own profile and security settings. Ownership transfer is a separate controlled, audited process (03 §19 S-03-5). | PO decision 2026-12-16 (OI-05-2) |

### 1.2 Scope levels and inheritance
```
Platform (P)  ── not part of tenant hierarchy; platform permissions only
Tenant (T)  ⊃  Company (C)  ⊃  Branch (B)  ⊃  Warehouse (W)
```
- A grant at a level covers that unit and everything below it (e.g., a Branch-scoped Warehouse Staff covers all warehouses of that branch).
- **Business Units are never a scope** (R-01, BR-TEN-09).

### 1.3 How a record's scope is resolved
| Record type | Scope key used for the check |
|---|---|
| Tenant-shared master data (items, suppliers, customers, tax codes, reference data) | Tenant (read also allowed to any member whose company has the record enabled) |
| Company-specific settings (price lists, item×company, approval matrix, period lock, numbering) | Company |
| Company-owned documents (PR, PO, SO, invoices, notes, payments, refunds, returns) | Company + **branch** of the document |
| Stock documents (receipt, issue, adjustment, opname, shipment, bin move) | Company + branch + **warehouse** of the document |
| Transfer | Dispatch actions: origin warehouse; receive actions: destination warehouse; view: either |
| Stock balances, movements | Warehouse |
| Valuation (AVG, values, COGS, margins) | Company **and** `view_cost` |
| Reports | Intersection of report filters with caller's scopes (§4.4 of PRD) |
| Audit records | Scope of the audited record; tenant-level events require Tenant scope |

### 1.4 Evaluation order (every request)
1. Authenticated identity (and MFA satisfied where required by IAM-06).
2. Active tenant membership = ACTIVE.
3. Tenant state (AZ-07) and support-session mode (read-only unless write approved).
4. Resolve target record scope (§1.3); if outside every assignment → *not found*.
5. Permission present in an assignment covering that scope → else *not found* (for reads of specific records) or *forbidden* (for actions on records the user can see).
6. Segregation-of-duty and approval-matrix checks (§5).
7. Business validation (state machine, period lock, stock, etc.).

---

## 2. Roles

| Code | Role | Assignable scopes | Default intent |
|---|---|---|---|
| `PSA` | Platform Super Administrator | P | Tenant lifecycle, platform operations, Path P MFA operator. No tenant data. |
| `SYS` | System / Background Worker | P (service identity), executes in the tenant context of a job | Jobs only (§6). |
| `TO` | Tenant Owner | T | Accountable owner: full administration, support-access approval, owner management, all reads. |
| `TA` | Tenant Administrator | T | Administration except owner management and support-access approval. |
| `CM` | Company Manager | C, B | Oversight, approvals within matrix, cost visibility, reports. |
| `PUR` | Purchasing Staff | C, B | Suppliers, items, PR, PO, purchase returns. |
| `WH` | Warehouse Staff | B, W | Receiving, issuing, transfers, counts, bins, pick/pack/ship. |
| `SAL` | Sales Staff | C, B | Customers, SO, backorders, sales returns. |
| `FIN` | Finance Staff | C | Invoices, payments, notes, refunds, write-offs, period lock. |
| `AUD` | Auditor / Read-only | T, C, B, W | Read records and audit logs in scope. **No mutations.** |
| `AUDX` | Auditor with Export *(predefined variant)* | T, C, B, W | Same as `AUD` + `data.export`, `audit.export`. Implements PRD "export if granted" without custom roles. **Approved by PO 2026-12-16 (OI-05-1).** Exports respect scope, classification and masking, are audited, and never carry mutation permissions. |

---

## 3. Permission catalog

Legend for the matrix in §4: **●** granted · **A** granted, usable only where the approval matrix assigns a level to this role (§5) · **○** granted but only through an approved support session · **—** not granted (deny).
"Min scope" = lowest scope level at which the permission is meaningful.

### 3.1 Platform
| Code | Description | Min scope |
|---|---|---|
| `platform.tenant.view` | View tenant registry (name, status, plan metadata; no business data) | P |
| `platform.tenant.provision` | Create tenant and issue initial Owner invitation (ORG-01) | P |
| `platform.tenant.configure` | Platform-level tenant configuration (quotas, flags) | P |
| `platform.tenant.suspend` | **Tenant suspension** and reactivation (ORG-04) | P |
| `platform.support_access.request` | **Support access**: request a support session (BR-TEN-07) | P |
| `platform.mfa_reset.initiate` | **MFA reset** Path P, operator A: open request, record identity verification (MFA-05) | P |
| `platform.mfa_reset.approve` | **MFA reset** Path P, operator B: approve a request opened by someone else (MFA-05) | P |
| `platform.identity.email_change` | Change a person's sign-in address after verifying them (Q-12); not for operator accounts | P |
| `platform.audit.view` | Platform audit log (provisioning, suspension, support sessions, Path P resets); no tenant business data | P |
| `platform.integrity.view` | Integrity-check results as metadata (counts, pass/fail), no business values | P |

### 3.2 Tenant administration and identity
| Code | Description | Min scope |
|---|---|---|
| `tenant.settings.manage` | Tenant/company settings: tolerances, reservation expiry, BU-mandatory flag, payment-term defaults (ORG-05) | T |
| `tenant.approval_matrix.manage` | Maintain approval matrix tiers/levels (BR-APR-01) | T |
| `tenant.org.manage` | Companies, branches, business units, warehouses, Tax Business Locations (ORG-02/03/07) | T |
| `warehouse.bin.manage` | Create/deactivate bins in a warehouse (WHS-06) | W |
| `tenant.numbering.manage` | Document numbering sequences (ORG-03) | C |
| `tenant.user.invite` | Invite users and revoke invitations (IAM-01) | T |
| `tenant.user.role_assign` | Assign/remove predefined roles with scopes (IAM-03) | T |
| `tenant.user.disable` | Disable/re-enable memberships (IAM-05) | T |
| `tenant.owner.manage` | Add/remove Tenant Owners | T |
| `tenant.mfa.policy.manage` | Enforce MFA for non-privileged roles (IAM-06) | T |
| `tenant.mfa_reset.execute` | **MFA reset** Path T (single-tenant, non-privileged subjects only, MFA-03) | T |
| `tenant.support_access.approve` | **Support access** approval/revocation, incl. write escalation (BR-TEN-07) | T |
| `tenant.data_export` | **Data export**: full tenant export (ORG-06), allowed during suspension | T |
| `restricted_data.reveal` | Reveal masked RESTRICTED values (bank accounts, NIK) in UI; each reveal audited (NFR-SEC-11) | C |

### 3.3 Master data
| Code | Description | Min scope |
|---|---|---|
| `item.view` | View items enabled for the company | C |
| `item.manage` | Create/edit/deactivate items, UoM conversions, barcodes, company enablement (MDM-01/02/03/09/10) | T |
| `masterdata.import` | Run CSV import (dry run + commit) for items, customers, suppliers, price lists, bins (MDM-08) | T |
| `reference_data.manage` | Categories, payment terms, reason codes (MDM-06/07) | T |
| `tax.view` | View tax codes, versions, categories, determination table | T |
| `tax.manage` | Maintain tax codes/versions/categories/determination (MDM-05, §9B) | T |
| `tax.override` | Override determined tax code on a draft line (BR-TAX-03) | C |
| `price_list.view` | View price lists | C |
| `price_list.manage` | Maintain price lists and customer assignment (MDM-04) | C |
| `supplier.view` | View suppliers and statements | C |
| `supplier.manage` | Create/edit suppliers, company enablement (SUP-01/02) | T |
| `supplier.status.manage` | Set ACTIVE / ON_HOLD / INACTIVE (SUP-03) | C |
| `supplier.bank.manage` | Propose supplier bank-detail changes (SUP-05) | C |
| `supplier.bank.confirm` | Confirm a bank-detail change proposed by someone else (SUP-05) | C |
| `customer.view` | View customers and statements | C |
| `customer.manage` | Create/edit customers, groups, company enablement (CUS-01/04) | T |
| `customer.credit_limit.manage` | Set credit limit and WARN/BLOCK mode (CUS-02) | C |
| `view_cost` | **Cost visibility**: inventory unit cost, AVG, inventory value, COGS, margins, valuation card and cost trace (A-16, NFR-SEC-11 CONFIDENTIAL) | C |

> `view_cost` governs **inventory cost and margin data**. Supplier prices on purchasing documents are visible through the purchasing/finance document permissions; Warehouse screens show quantities without prices or costs.

### 3.4 Inventory and warehouse
| Code | Description | Min scope |
|---|---|---|
| `inventory.view` | Balances, stock card (quantities), movements, reservations, in-transit | W |
| `inventory.receipt.post` | Create and post goods receipts against approved POs (WHS-01) | W |
| `inventory.issue.create` | Create/submit stock issues; post once approved (INV-03) | W |
| `inventory.issue.approve` | **Inventory issue approval** (matrix level) | W |
| `inventory.adjustment.create` | Create/submit adjustments; post once approved (INV-04) | W |
| `inventory.adjustment.approve` | **Inventory adjustment approval** (matrix level) | W |
| `inventory.opening_stock.post` | Post opening stock with entered cost (INV-06) — requires `view_cost` too | W |
| `inventory.cost.enter` | Enter a unit cost where no AVG history exists (§9A) — requires `view_cost` | C |
| `inventory.opname.manage` | Plan, freeze, review and submit counts (INV-05, WHS-08) | W |
| `inventory.opname.count` | Enter counted quantities | W |
| `inventory.opname.approve` | Approve count variances (matrix level) | W |
| `inventory.transfer.create` | Create/submit transfers (origin scope) | W |
| `inventory.transfer.approve` | Approve transfers where the matrix requires it | W |
| `inventory.transfer.dispatch` | Post dispatch (origin warehouse) | W |
| `inventory.transfer.receive` | Post receipt and discrepancies (destination warehouse) | W |
| `inventory.bin_move.post` | Post bin-to-bin moves (WHS-06) | W |
| `inventory.reversal.post` | Reverse posted stock documents (VAL-08…11) | W |
| `inventory.reorder.manage` | Maintain reorder levels (INV-09) | W |
| `warehouse.pick.execute` | Generate and execute pick lists (WHS-03) | W |
| `warehouse.pack.execute` | Packing (WHS-04) | W |
| `warehouse.shipment.post` | Post shipments (WHS-05) | W |

### 3.5 Purchasing
| Code | Description | Min scope |
|---|---|---|
| `purchase_request.create` | Create/submit/withdraw/cancel PRs (PUR-01) | B |
| `purchase_request.approve` | **Purchase approval** — PR (matrix level) | B |
| `purchase_order.create` | Create/submit/revise/cancel POs, convert PR lines (PUR-02/03/04) | B |
| `purchase_order.approve` | **Purchase approval** — PO (matrix level) | B |
| `purchase_order.close` | Short-close remaining quantity (PUR-06) | B |
| `purchase_return.create` | Create/submit purchase returns (PUR-08) | B |
| `purchase_return.approve` | Approve purchase returns (matrix level) | B |
| `purchase_return.ship` | Post the outbound stock movement of a purchase return | W |

### 3.6 Sales
| Code | Description | Min scope |
|---|---|---|
| `sales_order.create` | Create/submit/confirm/cancel SOs (SAL-01…06) | B |
| `sales_order.approve` | **Sales approval** — discount/credit exceptions (SAL-03) | B |
| `sales_order.backorder.allocate` | Reserve backordered quantities (SAL-05) | B |
| `sales_return.create` | Create/submit sales returns (SAL-09) | B |
| `sales_return.approve` | Approve sales returns (matrix level) | B |
| `sales_return.receive` | Receive and inspect returned goods | W |
| `sales_return.unreferenced` | Return without a shipment reference (valued at AVG, §9A) | C |

### 3.7 Finance
| Code | Description | Min scope |
|---|---|---|
| `finance.view` | AR/AP balances, statements, aging | C |
| `supplier_invoice.create` | Register and post supplier invoices (PUR-07) | C |
| `supplier_invoice.override` | Override qty/price mismatch (PUR-07, BR-PUR-05) | C |
| `supplier_invoice.void` | Void unapplied supplier invoices (FIN-10) | C |
| `sales_invoice.create` | Create and post sales invoices (FIN-01) | C |
| `sales_invoice.void` | Void unapplied sales invoices (FIN-10) | C |
| `payment.create` | Create customer/supplier payment drafts and allocations (FIN-02/03) | C |
| `payment.approve` | Approve payments (matrix level) | C |
| `payment.post` | **Payment posting** (FIN-02/03) | C |
| `payment.reverse` | Reverse posted payments/refunds, undo allocations (FIN-05) | C |
| `payment.duplicate_confirm` | Post despite a probable-duplicate warning (FIN-04) | C |
| `credit_note.issue` | **Credit note issuance** (FIN-06) | C |
| `debit_note.issue` | **Debit note issuance** (FIN-07) | C |
| `note.approve` | Approve credit/debit notes (matrix level) | C |
| `refund.create` | Create/post refunds (FIN-08) | C |
| `refund.approve` | Approve refunds (matrix level) | C |
| `write_off.create` | Propose write-offs (FIN-11) | C |
| `write_off.approve` | Approve write-offs (matrix level) | C |
| `period_lock.manage` | Change the company period lock date (FIN-12) | C |

### 3.8 Reports, export, audit
| Code | Description | Min scope |
|---|---|---|
| `report.inventory.view` | Inventory reports (cost columns additionally need `view_cost`) | W |
| `report.purchasing.view` | Purchasing reports | B |
| `report.sales.view` | Sales reports (margin needs `view_cost`) | B |
| `report.finance.view` | Finance reports | C |
| `report.control.view` | Approval history, pending approvals, integrity results | C |
| `data.export` | **Data export** of lists/reports to CSV (RPT-03) | W |
| `audit.view` | **Audit-log access** for records in scope (AUD-04) | W |
| `audit.export` | Export audit records (masked, AUD-10) | C |

### 3.9 System worker
| Code | Description |
|---|---|
| `system.job.execute` | Run a queued job of an allowed type: `reservation.expire`, `export.generate`, `import.process`, `integrity.check`, `notification.send`, `support_session.expire`, `invitation.expire`, `mfa_request.expire`. |

---

## 4. Role × permission matrix

Columns: PSA · TO · TA · CM · PUR · WH · SAL · FIN · AUD · SYS (`AUDX` = `AUD` + `data.export` + `audit.export`).

### 4.1 Platform
| Permission | PSA | TO | TA | CM | PUR | WH | SAL | FIN | AUD | SYS |
|---|---|---|---|---|---|---|---|---|---|---|
| `platform.tenant.view` | ● | — | — | — | — | — | — | — | — | — |
| `platform.tenant.provision` | ● | — | — | — | — | — | — | — | — | — |
| `platform.tenant.configure` | ● | — | — | — | — | — | — | — | — | — |
| `platform.tenant.suspend` | ● | — | — | — | — | — | — | — | — | — |
| `platform.support_access.request` | ● | — | — | — | — | — | — | — | — | — |
| `platform.mfa_reset.initiate` | ● | — | — | — | — | — | — | — | — | — |
| `platform.mfa_reset.approve` | ● ¹ | — | — | — | — | — | — | — | — | — |
| `platform.identity.email_change` | ● | — | — | — | — | — | — | — | — | — |
| `platform.audit.view` | ● | — | — | — | — | — | — | — | — | — |
| `platform.integrity.view` | ● | — | — | — | — | — | — | — | — | — |
| Tenant business data (any) | ○ ² | | | | | | | | | |

¹ Never on a request the same operator initiated, never for themselves (AZ-08).
² Only inside an approved support session: read-only by default; writes only if the Tenant Owner approved write mode; ≤ 24 h.

### 4.2 Tenant administration and identity
| Permission | PSA | TO | TA | CM | PUR | WH | SAL | FIN | AUD | SYS |
|---|---|---|---|---|---|---|---|---|---|---|
| `tenant.settings.manage` | — | ● | ● | — | — | — | — | — | — | — |
| `tenant.approval_matrix.manage` | — | ● | ● | — | — | — | — | — | — | — |
| `tenant.org.manage` | — | ● | ● | — | — | — | — | — | — | — |
| `warehouse.bin.manage` | — | ● | ● | ● | — | — | — | — | — | — |
| `tenant.numbering.manage` | — | ● | ● | — | — | — | — | — | — | — |
| `tenant.user.invite` | — | ● | ● | — | — | — | — | — | — | — |
| `tenant.user.role_assign` | — | ● | ● ³ | — | — | — | — | — | — | — |
| `tenant.user.disable` | — | ● | ● ³ | — | — | — | — | — | — | — |
| `tenant.owner.manage` | — | ● | — | — | — | — | — | — | — | — |
| `tenant.mfa.policy.manage` | — | ● | ● | — | — | — | — | — | — | — |
| `tenant.mfa_reset.execute` | — | ● ⁴ | ● ⁴ | — | — | — | — | — | — | — |
| `tenant.support_access.approve` | — | ● | — | — | — | — | — | — | — | — |
| `tenant.data_export` | — | ● | ● | — | — | — | — | — | — | — |
| `restricted_data.reveal` | — | ● | ● | — | — | — | — | ● | — | — |

³ A Tenant Administrator cannot assign or remove `TO`, cannot assign `TA` to themselves, cannot remove `TA` from another person, and cannot disable an Owner or another Administrator (only Owners can). *Removal of `TA`: PO change of 2026-12-24 (P0.5c note N-1).* A refused removal answers `403` and is recorded in the security audit trail; Owners are still told by email when `TA` is removed.
⁴ Path T only: subject must be single-tenant (no other ACTIVE/INVITED membership) and hold no administrative role anywhere (MFA-03). Otherwise blocked → Path P.

### 4.3 Master data
| Permission | PSA | TO | TA | CM | PUR | WH | SAL | FIN | AUD | SYS |
|---|---|---|---|---|---|---|---|---|---|---|
| `item.view` | — | ● | ● | ● | ● | ● | ● | ● | ● | — |
| `item.manage` | — | ● | ● | — | ● | — | — | — | — | — |
| `masterdata.import` | — | ● | ● | — | ● | — | — | — | — | — |
| `reference_data.manage` | — | ● | ● | — | — | — | — | — | — | — |
| `tax.view` | — | ● | ● | ● | ● | — | ● | ● | ● | — |
| `tax.manage` | — | ● | ● | — | — | — | — | — | — | — |
| `tax.override` | — | — | — | — | — | — | — | ● | — | — |
| `price_list.view` | — | ● | ● | ● | — | — | ● | ● | ● | — |
| `price_list.manage` | — | ● | ● | ● | — | — | — | — | — | — |
| `supplier.view` | — | ● | ● | ● | ● | — | — | ● | ● | — |
| `supplier.manage` | — | ● | ● | — | ● | — | — | — | — | — |
| `supplier.status.manage` | — | ● | ● | ● | — | — | — | ● | — | — |
| `supplier.bank.manage` | — | — | — | — | — | — | — | ● | — | — |
| `supplier.bank.confirm` | — | ● | — | ● | — | — | — | ● ⁵ | — | — |
| `customer.view` | — | ● | ● | ● | — | — | ● | ● | ● | — |
| `customer.manage` | — | ● | ● | — | — | — | ● | — | — | — |
| `customer.credit_limit.manage` | — | ● | — | ● | — | — | — | ● | — | — |
| `view_cost` | — | ● | ● | ● | — | — | — | ● | ● | — |

⁵ Never on a change the same person proposed.

### 4.4 Inventory and warehouse
| Permission | PSA | TO | TA | CM | PUR | WH | SAL | FIN | AUD | SYS |
|---|---|---|---|---|---|---|---|---|---|---|
| `inventory.view` | — | ● | ● | ● | ● | ● | ● | ● | ● | — |
| `inventory.receipt.post` | — | — | — | — | — | ● | — | — | — | — |
| `inventory.issue.create` | — | — | — | — | — | ● | — | — | — | — |
| `inventory.issue.approve` | — | A | — | A | — | — | — | A | — | — |
| `inventory.adjustment.create` | — | — | — | — | — | ● | — | — | — | — |
| `inventory.adjustment.approve` | — | A | — | A | — | — | — | A | — | — |
| `inventory.opening_stock.post` | — | — | — | — | — | — | — | ● | — | — |
| `inventory.cost.enter` | — | — | — | ● | — | — | — | ● | — | — |
| `inventory.opname.manage` | — | — | — | ● | — | ● | — | — | — | — |
| `inventory.opname.count` | — | — | — | — | — | ● | — | — | — | — |
| `inventory.opname.approve` | — | A | — | A | — | — | — | A | — | — |
| `inventory.transfer.create` | — | — | — | — | — | ● | — | — | — | — |
| `inventory.transfer.approve` | — | — | — | A | — | — | — | — | — | — |
| `inventory.transfer.dispatch` | — | — | — | — | — | ● | — | — | — | — |
| `inventory.transfer.receive` | — | — | — | — | — | ● | — | — | — | — |
| `inventory.bin_move.post` | — | — | — | — | — | ● | — | — | — | — |
| `inventory.reversal.post` | — | — | — | ● | — | — | — | ● | — | — |
| `inventory.reorder.manage` | — | — | — | ● | ● | — | — | — | — | — |
| `warehouse.pick.execute` | — | — | — | — | — | ● | — | — | — | — |
| `warehouse.pack.execute` | — | — | — | — | — | ● | — | — | — | — |
| `warehouse.shipment.post` | — | — | — | — | — | ● | — | — | — | — |

Opening stock: `FIN` posts because entered costs are CONFIDENTIAL; quantities can be prepared by `WH` via import file handed to Finance (see 06, W02).

### 4.5 Purchasing
| Permission | PSA | TO | TA | CM | PUR | WH | SAL | FIN | AUD | SYS |
|---|---|---|---|---|---|---|---|---|---|---|
| `purchase_request.create` | — | — | — | ● | ● | ● | ● | — | — | — |
| `purchase_request.approve` | — | A | — | A | — | — | — | — | — | — |
| `purchase_order.create` | — | — | — | — | ● | — | — | — | — | — |
| `purchase_order.approve` | — | A | — | A | — | — | — | A | — | — |
| `purchase_order.close` | — | — | — | ● | ● | — | — | — | — | — |
| `purchase_return.create` | — | — | — | — | ● | — | — | — | — | — |
| `purchase_return.approve` | — | — | — | A | — | — | — | — | — | — |
| `purchase_return.ship` | — | — | — | — | — | ● | — | — | — | — |

### 4.6 Sales
| Permission | PSA | TO | TA | CM | PUR | WH | SAL | FIN | AUD | SYS |
|---|---|---|---|---|---|---|---|---|---|---|
| `sales_order.create` | — | — | — | — | — | — | ● | — | — | — |
| `sales_order.approve` | — | A | — | A | — | — | — | A | — | — |
| `sales_order.backorder.allocate` | — | — | — | ● | — | — | ● | — | — | — |
| `sales_return.create` | — | — | — | — | — | — | ● | — | — | — |
| `sales_return.approve` | — | — | — | A | — | — | — | — | — | — |
| `sales_return.receive` | — | — | — | — | — | ● | — | — | — | — |
| `sales_return.unreferenced` | — | — | — | ● | — | — | — | — | — | — |

### 4.7 Finance
| Permission | PSA | TO | TA | CM | PUR | WH | SAL | FIN | AUD | SYS |
|---|---|---|---|---|---|---|---|---|---|---|
| `finance.view` | — | ● | ● | ● | — | — | — | ● | ● | — |
| `supplier_invoice.create` | — | — | — | — | — | — | — | ● | — | — |
| `supplier_invoice.override` | — | — | — | A | — | — | — | — | — | — |
| `supplier_invoice.void` | — | — | — | — | — | — | — | ● | — | — |
| `sales_invoice.create` | — | — | — | — | — | — | — | ● | — | — |
| `sales_invoice.void` | — | — | — | — | — | — | — | ● | — | — |
| `payment.create` | — | — | — | — | — | — | — | ● | — | — |
| `payment.approve` | — | A | — | A | — | — | — | — | — | — |
| `payment.post` | — | — | — | — | — | — | — | ● | — | — |
| `payment.reverse` | — | — | — | — | — | — | — | ● | — | — |
| `payment.duplicate_confirm` | — | — | — | ● | — | — | — | ● ⁶ | — | — |
| `credit_note.issue` | — | — | — | — | — | — | — | ● | — | — |
| `debit_note.issue` | — | — | — | — | — | — | — | ● | — | — |
| `note.approve` | — | A | — | A | — | — | — | — | — | — |
| `refund.create` | — | — | — | — | — | — | — | ● | — | — |
| `refund.approve` | — | A | — | A | — | — | — | — | — | — |
| `write_off.create` | — | — | — | — | — | — | — | ● | — | — |
| `write_off.approve` | — | — | — | A | — | — | — | — | — | — |
| `period_lock.manage` | — | ● | — | — | — | — | — | ● | — | — |

⁶ A probable duplicate created by the same user requires a second person (CM or another FIN) to confirm.

### 4.8 Reports, export, audit
| Permission | PSA | TO | TA | CM | PUR | WH | SAL | FIN | AUD | SYS |
|---|---|---|---|---|---|---|---|---|---|---|
| `report.inventory.view` | — | ● | ● | ● | ● | ● | ● | ● | ● | — |
| `report.purchasing.view` | — | ● | ● | ● | ● | — | — | ● | ● | — |
| `report.sales.view` | — | ● | ● | ● | — | — | ● | ● | ● | — |
| `report.finance.view` | — | ● | ● | ● | — | — | — | ● | ● | — |
| `report.control.view` | — | ● | ● | ● | — | — | — | ● | ● | — |
| `data.export` | — | ● | ● | ● | ● | — | ● | ● | AUDX | — |
| `audit.view` | — | ● | ● | ● | — | — | — | — | ● | — |
| `audit.export` | — | ● | ● | — | — | — | — | — | AUDX | — |
| `system.job.execute` | — | — | — | — | — | — | — | — | — | ● |

### 4.9 Read access summary (record views)
Each role can view the documents of its own module within scope; additionally `CM`, `TO`, `TA`, `AUD` view all document types within scope; `FIN` views PO, receipts, SO and shipments (needed for matching and invoicing); `WH` views PO and SO lines (quantities only, no prices); `SAL` views shipment and invoice status for its orders; `PUR` views receipt status for its POs.

---

## 5. Approval matrix and limits

### 5.1 Rules
| ID | Rule | Source |
|---|---|---|
| AP-01 | Matrix per **document type × company**: ordered **amount tiers**; each tier has **1–3 sequential levels**; each level names one role (approver must hold the matching `*.approve` permission in scope). No parallel approvals. | BR-APR-01, D-06 |
| AP-02 | The tier is chosen by the document's total amount (company currency, tax-inclusive) at submission; stock documents use **absolute value at current AVG**. | BR-APR-01 |
| AP-03 | No tier matches → auto-approved, recorded as "auto-approved by policy vN". | §6 PRD |
| AP-04 | Requester can never approve; one person can never approve two levels of the same document — even holding several roles. | BR-APR-03 |
| AP-05 | Approver rights are re-evaluated at decision time (role, scope, membership, tenant state). | BR-APR-02 |
| AP-06 | A material change after approval (lines, quantities, prices, counterparty, warehouse, amount tier) voids all decisions; re-submission required. | BR-APR-05 |
| AP-07 | Matrix changes create a new policy version; in-flight documents keep the version captured at submission. | BR-APR-04 |
| AP-08 | Rejection at any level ends the approval; the document becomes REJECTED. | §6 PRD |
| AP-09 | Approval limit per role per company (IAM-08) is expressed by the highest tier in which the role appears; a role cannot approve a level outside the tiers it is configured for. | IAM-08 |

### 5.2 Demo-tenant seed (illustrative, configurable; resolves PRD §18.3 item)
Amounts in IDR. "jt" = juta (1,000,000).

| Document type | Tier | Level 1 | Level 2 | Level 3 |
|---|---|---|---|---|
| Purchase request | any amount | CM | — | — |
| Purchase order | ≤ 10 jt | CM | — | — |
| | > 10 jt – 100 jt | CM | FIN | — |
| | > 100 jt | CM | FIN | TO |
| Supplier payment | ≤ 50 jt | CM | — | — |
| | > 50 jt | CM | TO | — |
| Customer payment | — (no approval; posting by FIN) | | | |
| Sales order exception (discount over limit or credit) | any | CM | — | — |
| | credit exceeded by > 100 jt | CM | FIN | — |
| Stock adjustment / issue / opname variance | ≤ 1 jt | auto | | |
| | > 1 jt – 25 jt | CM | — | — |
| | > 25 jt | CM | FIN | — |
| Transfer | — (no approval by default) | | | |
| Purchase return / sales return | any | CM | — | — |
| Credit / debit note | ≤ 10 jt | CM | — | — |
| | > 10 jt | CM | TO | — |
| Refund | ≤ 10 jt | CM | — | — |
| | > 10 jt | CM | TO | — |
| Write-off | any | CM | — | — |
| Supplier-invoice mismatch override | any | CM | — | — |

### 5.3 Discount limits (seed)
| Role | Max line discount without approval |
|---|---|
| SAL | 5% |
| CM | 15% (approves beyond SAL's limit; above 15% requires TO — configurable) |

---

## 6. System / Background Worker rules
| ID | Rule |
|---|---|
| SY-01 | Runs under a named service identity per job type; every action audited with that identity and the job ID. |
| SY-02 | Jobs execute in the tenant (and company) context recorded on the job; cross-tenant jobs are forbidden except platform maintenance that touches no business data. |
| SY-03 | User-initiated jobs (exports, imports) **re-check the requester's permissions and scopes at execution time**; if lost, the job fails safely. |
| SY-04 | The worker cannot approve, post business documents on its own initiative, change roles or reset MFA. Allowed state changes: reservation expiry (if enabled), invitation/session/request expiry, import commits requested by an authorized user. |
| SY-05 | In a suspended tenant only `export.generate` (for TO/TA), `notification.send` and expiry jobs run. |

---

## 7. Boundary tests (minimum, per scope level)
Required by NFR-SEC-03; detailed scenarios in 04.
| ID | Test |
|---|---|
| BT-01 | User of tenant A requests any record of tenant B by ID → *not found*; audit records attempt. |
| BT-02 | Company-scoped user requests a record of another company in the same tenant → *not found*. |
| BT-03 | Branch-scoped user lists documents → only own branch; direct ID of other branch → *not found*. |
| BT-04 | Warehouse-scoped user posts a receipt into a non-assigned warehouse → *not found*. |
| BT-05 | Transfer: origin-only user cannot receive at destination; destination-only user cannot dispatch. |
| BT-06 | User without `view_cost` gets no cost fields in any response, report or export (fields absent, not blank). |
| BT-07 | Tampered tenant/company ID in payload is ignored/rejected; server-derived context wins. |
| BT-08 | Suspended tenant: every write returns `TENANT_SUSPENDED`; TO/TA export still works. |
| BT-09 | Support session read-only: write attempt rejected; session expiry at 24 h enforced. |
| BT-10 | Requester attempts own approval; same user attempts level 2 after level 1 → `SOD_VIOLATION`. |
| BT-11 | Tenant admin attempts Path T reset on a multi-tenant or privileged identity → blocked, `MFA_RESET_PATH_P_REQUIRED`. |
| BT-12 | Path P approver = initiator → blocked. |

---

## 8. Open items
| ID | Item | Proposed handling |
|---|---|---|
| OI-05-1 | PRD says Auditor may export "if granted", but custom roles are deferred. | Predefined variant `AUDX` (Auditor with Export). **Approved** by PO 2026-12-16. |
| OI-05-2 | Tenant Owner self-assigning operational roles. | **Not approved** by PO 2026-12-16. Self-role assignment is prohibited (AZ-10). Ownership transfer uses a separate controlled process (open: 08 AI-01). |
