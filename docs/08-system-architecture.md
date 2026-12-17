# STOCKWISE — System Architecture (Deliverable 08)

| Field | Value |
|---|---|
| Document | 08 — System Architecture |
| Version | 1.0 — PROPOSED, for Product Owner review |
| Date | 2026-12-16 |
| Baseline | [PRD v1.2](02-prd.md) · [03 FRS v1.1](03-functional-requirements.md) · [04 Stories v1.1](04-user-stories-acceptance-criteria.md) · [05 Permissions v1.1](05-role-permission-matrix.md) · [06 Workflows v1.1](06-business-process-workflows.md) · [07 UI/UX v1.1](07-ui-ux-design-requirements.md) · [Traceability matrix v1.1](traceability-matrix.md) |
| Decision records | [architecture-decisions/](architecture-decisions/README.md) (ADR-001 … ADR-012) |
| Delivery | Planning phase **A0** of the [Delivery Phase Strategy](delivery-phase-strategy.md) |
| Scope boundary | Architecture planning only. **Not included:** database schema (Deliverable 09), API specification (10), detailed security/NFR values (11), roadmap (12), code, migrations, dependency installation, Docker files and deployment. Code-like fragments in this document are **explanatory pseudocode** only. |

> **Capacity claim policy (PRD §12.3, D-01).** Every capacity figure in this document is a **design and verification target**, not a measured result. No statement here claims that the architecture already meets a load target. Targets become claims only after a recorded load test (dataset, hardware, results).

---

## 0. Summary

STOCKWISE is proposed as a **modular monolith**: one TypeScript codebase with strict module boundaries. It deploys as two runtime processes from the same build, an **API process** (stateless, horizontally scalable) and a **worker process** (background jobs). Both use **one PostgreSQL database**. The system adds only two pieces of infrastructure: S3-compatible **object storage** for attachments and exports, and an **SMTP relay** for email. There is no message broker, no cache and no microservices in the MVP.

The architecture rests on six decisions:

1. **Tenant isolation** uses a shared database and shared schema. Every tenant-owned row carries a `tenant_id`. Isolation is enforced in four layers:
   - the application's authorization layer;
   - tenant-scoped data access that cannot run without a tenant context;
   - **PostgreSQL Row-Level Security (RLS)** as a backstop;
   - composite foreign keys that make cross-tenant references impossible.
2. **Inventory integrity** uses an append-only stock ledger and balance projections updated in the **same transaction**. One **valuation-state row per item × company** acts as the serialization point. Because every movement of an item in a company, in any warehouse, bin or in-transit position, locks that row, the moving weighted average stays company-wide and the back-dating guard is race-free.
3. **Background processing** uses a PostgreSQL-backed job queue. Jobs are enqueued **inside** the business transaction, so the queue table doubles as a transactional outbox.
4. **Sessions** are server-side, with opaque, revocable tokens in HTTP-only cookies. JWTs are not used, because PRD revocation rules (IAM-05, MFA-07, NFR-SEC-05) require immediate invalidation.
5. **Reporting** uses the operational database through a separate, time-limited read pool, plus job-maintained reporting tables protected by RLS. A read replica is a documented scale step, not an MVP component.
6. **Attachments** are stored in a private object-storage bucket and accessed only through the API, after authorization.

---

## 1. Architecture drivers

### 1.1 Goals (from the approved baseline)

| # | Goal | Primary sources |
|---|---|---|
| G-01 | Multi-tenant data isolation; client-supplied identifiers are never authorization | NFR-SEC-01…03, BR-TEN-01…06, 05 AZ-05 |
| G-02 | Multi-company structure Tenant → Company → Branch → Warehouse → optional Bin | ORG-02, R-01, R-02 |
| G-03 | Fine-grained scoped authorization (permission ∩ scope, deny by default, SoD) | IAM-03, 05 AZ-01…10 |
| G-04 | Inventory ledger integrity; no negative stock; immutable postings | INV-01, INV-10, BR-INV-01…12 |
| G-05 | Company-wide moving weighted average per item × company, reproducible | D-02, VAL-01…15 |
| G-06 | Concurrent stock operations without double allocation | SD-07, BR-INV-07, NFR-REL-01 |
| G-07 | Purchase-to-pay and order-to-cash workflows | W-P2P, W-O2C, W05…W22 |
| G-08 | Approval matrix with ≤ 3 sequential levels and SoD | D-06, BR-APR-01…05 |
| G-09 | Immutable posted documents; corrections by reversal | BR-REL-01, BR-FIN-04, VAL-08 |
| G-10 | Auditability without secrets | AUD-01…10, NFR-SEC-11 |
| G-11 | Indonesian localization and configurable taxation (not certified tax software) | L10N-01…09, BR-TAX-01…12 |
| G-12 | Reliable background processing | NFR-REL-03, NFR-PERF-03, 05 SY-01…05 |
| G-13 | Monochrome enterprise web interface | PRD §11, 07 UX-PRN-01…05 |
| G-14 | Portfolio-scale capacity targets (design targets) | PRD §12.3 |
| G-15 | Operational simplicity for a small team | D-01, NFR-MNT-01…06 |

### 1.2 Constraints

| # | Constraint |
|---|---|
| K-01 | Portfolio / reference implementation, small team, no SLA/RPO/RTO (D-01). Backup and restore must be documented and tested (NFR-REL-05). |
| K-02 | Single currency per company (IDR default); no GL; AR/AP sub-ledger only (D-03, D-08, BR-FIN-08). |
| K-03 | The stack direction from the PO brief: React + TypeScript frontend, Node.js + TypeScript backend, PostgreSQL. |
| K-04 | No unnecessary infrastructure; every dependency needs an architectural reason. |
| K-05 | The monochrome design system is mandatory and wins conflicts (07 precedence rule). |

### 1.3 Capacity targets and derived design estimates

PRD §12.3 targets, with estimates derived from them to size the design. The derived figures are **arithmetic from the targets plus stated assumptions**, not measurements.

| Dimension | PRD target | Derived design estimate (assumption) |
|---|---|---|
| Tenants | 10 initial; 100 future scenario | — |
| Companies / tenant; warehouses / company | 20; 50 | Up to 1,000 warehouses per tenant |
| Named / concurrent users per tenant | 1,000 / 200 | 2,000 concurrent users at 10 tenants; ≈ 200 API req/s if each active user averages 1 request per 10 s |
| Active items per tenant | 100,000 | Up to 2,000,000 valuation-state rows per tenant in the worst case (item × company) |
| Stock movements / tenant / day | 50,000 | 500,000/day at 10 tenants ≈ 183 M/year ≈ **1.3 billion movements over 7 years**; 13 billion in the 100-tenant scenario |
| Peak posting rate | — | If 50 % of daily volume lands in an 8-hour window with a 5× burst: ≈ 45 movements/s at 10 tenants, ≈ 450/s at 100 tenants |
| Online history | 7 years | Ledger, cost records and audit need time-based partitioning (NFR-PERF-06) |

**Consequence for the design:** the 10-tenant target fits a single PostgreSQL primary with partitioned history tables. The 100-tenant scenario is where a read replica, partition archiving and possibly tenant sharding become necessary (§16, risk AR-03). That scenario is designed for (tenant-leading keys, no cross-tenant joins) but not built.

---

## 2. Architecture style evaluation

### 2.1 Options

| Criterion | Modular monolith (one deployable, strict modules, API + worker processes) | Microservices (service per domain, own DB) | Classic layered monolith (no module boundaries) | Serverless functions + managed services |
|---|---|---|---|---|
| Complexity | Low–moderate; boundaries enforced by tooling | High: service discovery, contracts, distributed tracing, versioning | Low at first, high later (coupling grows) | Moderate; many small units and vendor-specific glue |
| Data consistency | **Single ACID transaction** across ledger, valuation, balances, open items, audit (BR-REL-01) | Posting spans services → sagas and compensations; the atomic posting rule (SD-08) becomes very hard | ACID, but no ownership rules | ACID only within one function's DB call; cold-start and connection-pool issues with PostgreSQL |
| Deployment | One image, two commands | Many pipelines and runtimes | One unit | Many functions; provider-specific |
| Development cost | Lowest for a small team | Highest | Low initially | Moderate; local emulation is awkward |
| Testing | Integration tests against one real database cover full workflows | Contract tests plus end-to-end environments | Easy but tangled | Hard to test locally end to end |
| Scaling | Horizontal API replicas; separate worker scaling; DB vertical + replica | Independent per service | Same as modular | Automatic per function; DB remains the bottleneck |
| Operational overhead | One database, one queue (in DB), one storage bucket | Broker, gateway, per-service DBs, observability stack | Same as modular | Low servers, high configuration surface |
| Future extensibility | Modules can be extracted later along existing boundaries | Already split | Extraction requires untangling first | Tied to provider |

### 2.2 Recommendation

**Adopt the modular monolith** (ADR-001). The PO's initial preference holds up under independent evaluation, for these reasons:

1. **The core invariant is transactional.** A stock posting must update the ledger, valuation state, balances, reservations, document status, audit and (for finance documents) open items atomically (SD-08). In one database this is one transaction. Across services it would need a saga, and a failed compensation could leave the ledger and valuation inconsistent. That would contradict VAL-15 and the integrity checks in NFR-REL-04.
2. **The scale target does not require independent scaling.** The estimated peak of about 45 movements per second at 10 tenants is well within one PostgreSQL primary (to be confirmed by load test). The API is stateless and can be replicated.
3. **Team size.** Microservices would multiply pipelines, contracts and runtime infrastructure without solving a stated requirement.
4. **Enterprise patterns are still demonstrated.** Bounded contexts, ports and adapters, an outbox, idempotent commands, RLS, append-only ledgers and ADRs are all present. They are not tied to network distribution.

**What is rejected:** microservices (no requirement justifies distributed transactions), a layered monolith without boundaries (fails maintainability goals) and serverless (a poor fit for long transactions with row locks and pooled PostgreSQL connections).

**Escape hatch:** module boundaries (§4), module-owned PostgreSQL schemas and in-process ports keep extraction possible. The most likely future candidates are Notifications and Reporting, because they are already asynchronous and read-only respectively.

---

## 3. System context and containers

### 3.1 System context

```mermaid
%%{init: {'theme':'neutral'}}%%
flowchart LR
  subgraph Users["People"]
    TU["Tenant users<br/>(Owner, Admin, Manager, Purchasing,<br/>Warehouse, Sales, Finance, Auditor)"]
    PA["Platform administrators<br/>(provisioning, suspension,<br/>support access, Path P MFA reset)"]
  end
  SW["STOCKWISE<br/>multi-tenant business management<br/>web application"]
  MAIL["Email relay (SMTP)<br/>invitations, approvals,<br/>security notifications"]
  OBJ["Object storage (S3-compatible)<br/>attachments, exports, backups"]
  BPW["Breached-password<br/>screening source<br/>(decided in 11)"]
  TU -- "HTTPS (browser)" --> SW
  PA -- "HTTPS (browser)" --> SW
  SW -- "SMTP over TLS" --> MAIL
  SW -- "HTTPS (S3 API)" --> OBJ
  SW -. "k-anonymity range query<br/>or offline corpus" .-> BPW
  MAIL -- "email" --> TU
  MAIL -- "email" --> PA
```

There are no bank, payment-gateway, tax-authority or ERP integrations in the MVP (D-08, PRD out-of-scope list). Tax output is not submitted to DJP systems. STOCKWISE is **not certified tax-compliance software** (BR-TAX disclaimer).

### 3.2 Containers

```mermaid
%%{init: {'theme':'neutral'}}%%
flowchart TB
  B["Browser<br/>React SPA (static assets)"]
  subgraph Edge["Edge"]
    RP["Reverse proxy<br/>TLS termination, security headers,<br/>static asset serving, /api routing"]
  end
  subgraph App["Application (one codebase, one image)"]
    API["API process × N<br/>stateless HTTP API<br/>(all modules, in-process)"]
    WRK["Worker process × 1..M<br/>background jobs, scheduler<br/>(same modules, job adapters)"]
  end
  subgraph Data["Data"]
    PG[("PostgreSQL<br/>operational data, ledgers, audit,<br/>job queue, sessions, rate-limit counters")]
    OS[("Object storage<br/>private bucket(s):<br/>attachments, exports")]
  end
  SMTP["SMTP relay"]
  SEC["Secret store<br/>(platform-provided)"]
  OBS["Logs and metrics sink"]
  B -- "HTTPS" --> RP
  RP -- "static files" --> B
  RP -- "HTTP /api" --> API
  API -- "SQL (pooled, TLS)" --> PG
  WRK -- "SQL (pooled, TLS)" --> PG
  API -- "S3 API" --> OS
  WRK -- "S3 API" --> OS
  WRK -- "SMTP/TLS" --> SMTP
  SEC -. "injected at start" .-> API
  SEC -. "injected at start" .-> WRK
  API -. "JSON logs, metrics" .-> OBS
  WRK -. "JSON logs, metrics" .-> OBS
```

| Container | Responsibility | State |
|---|---|---|
| React SPA | All screens per 07; no authoritative calculation (price, tax, cost, availability and permissions are server-side; UX-FRM-04) | None beyond UI state; no tokens in JavaScript-readable storage |
| Reverse proxy | TLS, HSTS, CSP and other headers, gzip/brotli, request size limits, routing `/api/*` to API and everything else to static assets | None |
| API process | HTTP adapter for all modules; authentication, tenant context, authorization, commands, queries | **Stateless** (NFR-PERF-04); sessions and rate-limit counters live in PostgreSQL |
| Worker process | Job execution (exports, imports, notifications, reservation expiry, support-session expiry, integrity checks, reporting refresh, backorder allocation, orphan cleanup); cron scheduling | Stateless; job state in PostgreSQL |
| PostgreSQL | System of record, including the job queue | All durable state except files |
| Object storage | Attachment and export files; optional backup target | Files; private only |
| SMTP relay | Outbound email | External |

The API and worker are **the same build** started with different entry points. Modules are linked into both; the worker uses the same application services, so business rules cannot diverge between interactive and background paths.

---

## 4. Domain and module architecture

### 4.1 Module catalog

Each module owns its tables, which live in a **module-owned PostgreSQL schema namespace** (detailed in 09). No other module reads or writes those tables directly. Other modules use the owner's **public application-service interface** (commands) or **query interface** (reads). Reporting is the one exception: it reads module-published, read-only reporting views (§10).

| Module | Responsibility | Owns (business data) | Public interface (examples, not an API spec) | PRD/FR coverage |
|---|---|---|---|---|
| **IAM** (Identity & Access) | Identities, credentials, MFA, sessions, invitations, memberships, role assignments, **authorization service** (policy evaluation), MFA recovery and reset paths | Identities, password hashes, encrypted TOTP secrets, hashed recovery codes, sessions, memberships, role assignments, MFA reset requests | `authenticate`, `resolveRequestContext`, `authorize(actor, permission, target)`, `scopeFilter(actor, permission)`, `assignRole`, `resetMfaPathT/P` | IAM-01…10, MFA-01…10, FR-TEN-07 (support principal) |
| **Tenancy & Organization** | Tenant registry and lifecycle, companies, branches, business units, warehouses, bins, Tax Business Locations, company settings, document numbering, **posting calendar (period lock)**, support-access grants | Tenants, org units, settings, numbering counters, period-lock state, support sessions | `getCompanyContext`, `companyToday(companyId)`, `assertPeriodOpen`, `nextDocumentNumber`, `suspendTenant` | ORG-01…07, FR-TEN-07, FIN-12 (state), L10N-02/06…09 |
| **Master Data (MDM)** | Items, UoM and conversions, price lists, payment terms, reason codes, barcodes, **parties** (suppliers, customers, customer groups) with company enablement and statuses | Item, party and pricing masters | `getItemForCompany`, `resolvePrice`, `assertSupplierCanReceive/Order/BePaid`, `importMasters` | MDM-01…10, SUP-01…03, SUP-05, CUS-01, CUS-04 |
| **Inventory & Warehouse** | Stock-native documents (issue, adjustment, opening stock, stock count, transfer, bin move); **the stock posting engine**; stock ledger; balances; reservations; count freezes; in-transit | Stock ledger, balance projections, reservations, freezes, stock-native documents | `postStockMovements(cmd)` (the only way to change stock), `reserve`, `release`, `consumeReservation`, `availability` | INV-01…10, WHS-02, WHS-06…08 |
| **Inventory Valuation** | Moving weighted average per item × company; valuation sequence; back-dating guard state; cost calculation records; replay | Valuation state, cost calculation records (VAL-13) | Called **only** by the posting engine: `lockAndValue(items, movements)`; `replay(item, company)` | INV-07, VAL-01…15, BR-INV-09/12 |
| **Procurement** | Purchase requests, purchase orders and revisions, **goods receipts**, purchase returns, short-close | PR, PO, goods receipt, purchase return documents | `submitPurchaseOrder`, `postGoodsReceipt`, `receivableQuantities(poId)` | PUR-01…06, PUR-08, WHS-01 |
| **Sales** | Sales orders with server pricing, discount/credit approval triggers, reservations on confirmation, backorders, **pick lists, packing, shipments**, sales returns | SO, pick, pack, shipment, sales return documents | `confirmSalesOrder`, `postShipment`, `shippedQuantities(soId)` | SAL-01…09, WHS-03…05, CUS-02 (via port) |
| **Finance Operations** | Sales invoices, **supplier invoice registration and matching**, customer and supplier payments, allocations, credit/debit notes, refunds, voids, write-offs, AR/AP open items, statements and aging | Invoices, payments, allocations, notes, refunds, open items | `postSalesInvoice`, `registerSupplierInvoice`, `postPayment`, `creditExposure(customerId)` | FIN-01…14, PUR-07, SUP-04, CUS-03 |
| **Tax Engine** | Tax codes and versions, determination table, calculation (STANDARD, FIXED_RATE, ZERO_RATED, EXEMPT, NOT_COLLECTED, OUT_OF_SCOPE), rounding, snapshot production | Tax codes, versions, determination rules | `calculate(input) → TaxResult` (pure), `assertVersionMutable` | MDM-05, FIN-14, BR-TAX-01…12 |
| **Approvals** | Approval matrix policies (versioned), approval instances, sequential levels, SoD checks, decisions | Policies, instances, decisions | `startApproval(docRef, amount, company)`, `decide(instanceId, decision)`; port `ApprovableDocument` implemented by document owners | BR-APR-01…05, ORG-05, IAM-08 |
| **Notifications** | Email and in-app notifications from templates in EN/ID; delivery with retry | Notification records, delivery attempts | `enqueue(notification)` (transactional) | NOTIF-01…07, MFA-08 |
| **Reporting & Analytics** | Dashboards, reports, saved views, asynchronous exports, reporting tables | Reporting tables, saved views, export jobs and files (metadata) | `runReport`, `requestExport` | RPT-01…06, INV-08, PUR-09, FIN-13 |
| **Audit & Compliance** | Audit writer with allow-list redaction and classification, audit queries, masked export, retention purge, secret scan | Audit records (append-only) | `record(event)` (in transaction), `query`, `export` | AUD-01…10, NFR-SEC-11 |
| **Background Jobs** (technical) | Job runtime, scheduler, job context (tenant, actor, job identity), retries, quotas | Job queue tables (library-owned), job run metadata | `enqueue(job, ctx)` (transactional), `schedule(cron)` | NFR-REL-03, NFR-PERF-03/07, 05 SY-01…05 |
| **Shared kernel** (technical, no business data) | Decimal money and quantity, identifiers, company-timezone clock, error codes (03 §2), request context types, idempotency helper | — | Value objects and helpers | SD-01…14 |

> **Placement notes.** The FR prefixes in 03 group requirements by business area, not by code module. Three deliberate placements: **goods receipt** (FR-WHS-01) lives in Procurement, and **pick, pack and shipment** (FR-WHS-03…05) live in Sales, because each is a step of that module's process and calls the Inventory posting engine. **Supplier invoice registration** (FR-PUR-07) lives in Finance, because it creates AP open items and must sit alongside debit notes and payments without creating a dependency cycle. Section 15 maps every FR group to its module.

### 4.2 Dependency rules

```mermaid
%%{init: {'theme':'neutral'}}%%
flowchart TB
  subgraph Process["Business process modules"]
    PRO["Procurement"]
    SAL["Sales"]
    FIN["Finance Operations"]
  end
  subgraph Core["Core domain services"]
    INV["Inventory & Warehouse<br/>(posting engine)"]
    VAL["Inventory Valuation"]
    TAX["Tax Engine"]
    APR["Approvals"]
    MDM["Master Data"]
  end
  subgraph Foundation["Foundation"]
    ORG["Tenancy & Organization"]
    IAM["IAM + Authorization"]
    AUD["Audit"]
    JOB["Background Jobs"]
    KER["Shared kernel"]
  end
  subgraph Edge2["Read / side-effect modules"]
    RPT["Reporting"]
    NOT["Notifications"]
  end
  PRO --> INV
  PRO --> MDM
  PRO --> TAX
  PRO --> APR
  SAL --> INV
  SAL --> MDM
  SAL --> TAX
  SAL --> APR
  SAL -. "CreditExposure port<br/>(implemented by Finance)" .-> FIN
  FIN -- "read interfaces" --> PRO
  FIN -- "read interfaces" --> SAL
  FIN --> MDM
  FIN --> TAX
  FIN --> APR
  INV --> VAL
  INV --> MDM
  INV --> APR
  APR -. "ApprovableDocument port<br/>(implemented by owners)" .-> PRO
  Process --> Foundation
  Core --> Foundation
  RPT -- "read-only reporting views" --> Process
  RPT -- "read-only reporting views" --> Core
  NOT --> IAM
  JOB --> NOT
```

**Allowed dependencies (compile-time).**

1. Every module may depend on the **foundation**: shared kernel, IAM authorization API, Tenancy & Organization context, Audit writer and Background Jobs enqueue.
2. Process modules depend on core domain services, never the reverse.
3. Finance may **read** Procurement and Sales through their query interfaces (matching, invoicing from shipped quantities, D-09). Procurement and Sales never depend on Finance directly.
4. Inventory depends on Valuation. Valuation depends only on the foundation.
5. Reporting depends on nothing at compile time except published reporting views and the foundation.

**Dependency inversion where a reverse need exists.**

- Sales needs a customer's AR exposure for the credit check (FR-CUS-02, FR-SAL-03). Sales defines a `CreditExposure` port, and Finance implements it. The binding happens at the composition root.
- Approvals must transition the approved document. Approvals defines the `ApprovableDocument` port, and each document-owning module registers an implementation. Approvals never imports those modules.

**Prohibited coupling (checked in CI by dependency-boundary lint rules and by database grants).**

| # | Prohibition | Why |
|---|---|---|
| PC-01 | Reading or writing another module's tables (SQL joins across module schemas outside reporting views) | Ownership; prevents hidden invariants |
| PC-02 | Any code other than the Inventory posting engine inserting stock ledger rows or changing balances or reservations | One enforcement point for BR-INV-01…12 |
| PC-03 | Any code other than Valuation writing valuation state or cost records | One enforcement point for VAL-01…15 |
| PC-04 | `UPDATE` or `DELETE` on ledger, cost records or audit records by any runtime role | Immutability (BR-INV-01, VAL-08, AUD-03) |
| PC-05 | Writing audit records except through the Audit writer (which redacts) | AUD-06…08 |
| PC-06 | Reporting writing operational tables | Isolation of reads (NFR-PERF-05) |
| PC-07 | The Tax Engine reading documents or persisting anything during calculation | Determinism, testability (BR-TAX-12) |
| PC-08 | Network I/O (SMTP, object storage, external HTTP) inside a database transaction | Lock duration, failure isolation (§9) |
| PC-09 | Using a database connection outside the tenant-scoped transaction helper for tenant data | RLS context must always be set (§5.4) |
| PC-10 | Circular module dependencies | Maintainability; extraction path |
| PC-11 | The SPA computing authoritative price, tax, cost, availability or permissions | UX-FRM-04, AZ-04 |
| PC-12 | Platform-administrator code paths reading tenant business tables outside an active support session | AZ-09, D-11 |

### 4.3 Inside a module

Each module uses the same internal layering (ports and adapters):

| Layer | Contents | May depend on |
|---|---|---|
| HTTP / job adapters | Request parsing and validation (schema), response mapping, job handlers | Application layer |
| Application services | Use cases (commands and queries); transaction boundary; authorization calls; audit and enqueue calls | Domain layer, ports, other modules' public interfaces |
| Domain | Entities, value objects, state machines (PRD §6, 06), domain rules, pure calculations | Shared kernel only |
| Persistence adapters | Repositories built on the query layer; tenant-scoped transactions; lock helpers | Database driver |

**Cross-module work in one transaction.** A command that spans modules, for example "post goods receipt", runs inside **one unit of work** opened by the initiating application service. Called modules receive the transaction handle explicitly, and none of them opens a second transaction. This is how atomic posting (SD-08) is achieved without distributed transactions.

---

## 5. Multi-tenant security architecture

*Highest-priority section. Decisions: ADR-002 (isolation strategy) and ADR-003 (data access and authorization model).*

### 5.1 Isolation options

| Criterion | Shared DB, shared schema, `tenant_id` column (+ RLS) | Schema per tenant | Database per tenant |
|---|---|---|---|
| Isolation strength | Logical; strong when combined with RLS, composite FKs and tenant-scoped access paths | Stronger namespace separation, but one DB role usually still sees all schemas | Strongest; physical separation |
| Cross-tenant identity (one login, many tenants, MFA-03 multi-tenant rules) | Natural: global identity table plus per-tenant memberships | Requires a shared global schema plus per-tenant schemas | Requires a separate global DB; cross-DB consistency |
| Migrations | One migration run | N migration runs; drift risk | N databases; orchestration needed |
| Platform operations (registry, integrity metadata, quotas) | Simple queries | Iterate schemas | Iterate databases |
| Connection pooling | One pool | Pool per schema or `search_path` switching | Pool per database; poor at 100 tenants |
| Capacity fit (10 → 100 tenants, PRD §12.3) | Good; partition by time, keys lead with `tenant_id` | Acceptable at 10, burdensome at 100 | Operationally heavy for a small team |
| Noisy neighbor | Mitigated by quotas (NFR-PERF-07) and partitioning | Same database, same risk | Isolated |
| Per-tenant restore / export | Export via application (ORG-06); point restore is whole-DB | Schema dump possible | Easiest |

### 5.2 Decision

**Shared database, shared schema, `tenant_id` on every tenant-owned row, with PostgreSQL RLS as defense in depth** (ADR-002).

Why this fits:

- The product needs **one identity across tenants** (IAM-07, MFA-03 to MFA-05), which is natural in a shared schema.
- The capacity target is tens of tenants, not thousands of isolated customers.
- A small team must run migrations, backups and restore drills, and this option means one database for each.
- The weaknesses of logical isolation are covered by the layers in §5.3.

**What we accept:**

- Point-in-time restore applies to the whole database, not per tenant. Tenant data export (ORG-06) is the per-tenant portability mechanism.
- Isolation correctness depends on the discipline enforced in §5.4. That discipline is tested, not assumed (BT-01…12).

### 5.3 Defense in depth

| Layer | Control | Fails safe because |
|---|---|---|
| L1 Edge | TLS; request size limits; rate limits per IP (NFR-SEC-07) | Abusive traffic stopped before business code |
| L2 Authentication | Opaque session token, server-side lookup, MFA state check (IAM-06) | No session means no context |
| L3 Tenant context resolution | The active tenant is a *selection*. The server verifies an ACTIVE membership for the session's identity, the tenant status (SUSPENDED → read-only, AZ-07) and any support-session limits | A forged tenant ID matches no membership and is denied (AZ-05, BT-07) |
| L4 Authorization | `authorize(actor, permission, target)` evaluates permission ∩ scope from 05, tenant state, SoD (AZ-08), self-assignment (AZ-10) and support-session mode. The target's tenant, company, branch and warehouse are **loaded from the record**, never taken from the request | Deny by default (AZ-01); out-of-scope returns `NOT_FOUND` (BR-TEN-06) |
| L5 Scoped data access | Queries receive a scope filter generated from the actor's assignments for the specific permission. Repositories cannot be called without a request context | A missing filter is a code-review and test failure (BT-02…05) |
| L6 PostgreSQL RLS | Every tenant-owned table has policies comparing `tenant_id` with a transaction-local setting. The runtime role is not the table owner and has no `BYPASSRLS`. `FORCE ROW LEVEL SECURITY` is enabled | If L4 or L5 has a bug, cross-tenant rows are still invisible. If the setting is missing, the policy matches nothing (fail closed) |
| L7 Referential integrity | Tenant-owned foreign keys include `tenant_id`, and company-owned ones include `company_id`, as composite keys | A row of tenant A cannot reference a row of tenant B even through a code bug (BR-TEN-03, CV-01) |
| L8 Audit and detection | Denied cross-tenant attempts are audited (BT-01); the daily integrity job checks for anomalies | Attempts are visible |

RLS enforces **only the tenant boundary**. Company, branch and warehouse scope are enforced in L4 and L5. This is deliberate: scope depends on role assignments per permission, and encoding that in SQL policies would duplicate the authorization model and make it hard to test. Keeping RLS to one simple rule (`tenant_id = context`) makes it reliable as a backstop.

### 5.4 Tenant context flow

```text
Pseudocode (explanatory only)

handle(request):
  session  = IAM.authenticate(request.cookies)           # opaque token → session row (global table)
  ctx      = IAM.resolveRequestContext(session, request.selectedTenant)
             # verifies ACTIVE membership, tenant status, MFA state, support-session grant
  withTenantTransaction(ctx, tx =>                        # BEGIN; SET LOCAL app.tenant_id = ctx.tenantId
      useCase.execute(tx, ctx, command))                  #   (transaction-local; reset on COMMIT/ROLLBACK)
```

- **Transaction-local context only.** The tenant setting is set with transaction-local semantics (the `SET LOCAL` / `set_config(..., true)` mechanism), so a pooled connection can never carry one tenant's context into another request.
- **The only gateway.** The data-access layer exposes tenant data only through `withTenantTransaction`. A raw pool handle is not exported to modules (PC-09, enforced by lint).
- **Global tables.** Identities, sessions, the tenant registry and platform-role assignments are accessed by IAM and Tenancy through narrowly granted paths. They contain no tenant business data.
- **Platform administrators** carry no tenant context, except inside an approved support session (§5.6).

### 5.5 Database roles (principle; exact grants in 09)

| Role | Used by | Rights |
|---|---|---|
| `owner` / migration role | Migration runs only | Owns schemas and tables; never used by the application at runtime |
| `app_runtime` | API and worker | DML on operational tables subject to RLS; **INSERT/SELECT only** on ledger, cost records and audit; no `BYPASSRLS`; no DDL |
| `app_reporting` | Reporting pool | SELECT on reporting views and tables, subject to RLS; strict statement timeout |
| `app_platform` | Platform-admin paths (registry, provisioning, suspension, platform audit) | Access to global tables; **no access** to tenant business tables |
| `maintenance` | Retention purge job (FR-AUD-05), partition management | Narrow DELETE/DETACH rights on expired partitions only; every run audited |

### 5.6 Background jobs and support access

**Jobs (05 SY-01…05).**

- Every job carries `{tenantId, companyId?, initiatingActorId?, jobType}`.
- The worker opens the same tenant-scoped transaction as the API.
- User-initiated jobs (exports, imports) **re-evaluate the initiator's permissions and scope at execution time** (SY-03) and fail safely if they were lost.
- System jobs run as a named service identity. Each identity has an explicit allow-list of permitted state changes (SY-04). A system job can never approve, post business documents on its own initiative, change roles or reset MFA.
- In a suspended tenant only the jobs listed in SY-05 run.

**Support access (BR-TEN-07, D-11, FR-TEN-07).**

- A support session is a tenant-owned grant: platform admin X, tenant T, mode READ_ONLY or WRITE, expiry at most 24 h, approved by a holder of `tenant.support_access.approve`.
- During the session the platform admin acts as a **support principal**. Its permissions are a fixed read-only set, plus a separately approved write subset that never includes approvals, MFA reset or role changes.
- Every request checks the grant: status ACTIVE, not expired (a time comparison, so it never depends on the expiry job), and the mode.
- Every audited event records `actor = platform admin, on_behalf_of = support session`.
- The UI shows the persistent banner (UX-SEC-05). Writes in read-only mode return `SUPPORT_SESSION_READ_ONLY`.

### 5.7 Trust boundaries

```mermaid
%%{init: {'theme':'neutral'}}%%
flowchart LR
  subgraph Untrusted["Untrusted zone"]
    BR["Browser / any client<br/>(all input untrusted,<br/>IDs are selectors only)"]
  end
  subgraph EdgeZone["Edge boundary"]
    PX["Reverse proxy<br/>TLS, headers, size limits"]
  end
  subgraph AppZone["Application boundary"]
    AU["Authentication<br/>(session lookup, MFA state)"]
    CTX["Tenant context resolution<br/>(membership, tenant status,<br/>support grant)"]
    AZ["Authorization service<br/>(permission ∩ scope, SoD,<br/>tenant state)"]
    UC["Use cases<br/>(scoped repositories)"]
  end
  subgraph DataZone["Data boundary"]
    RLS["PostgreSQL RLS<br/>tenant_id = transaction context"]
    T1[("Tenant A rows")]
    T2[("Tenant B rows")]
    GL[("Global tables:<br/>identities, sessions,<br/>tenant registry")]
  end
  subgraph PlatformZone["Platform administration"]
    PADM["Platform admin paths<br/>(app_platform role)"]
    SUP["Support principal<br/>(approved grant, ≤ 24 h,<br/>read-only default)"]
  end
  BR --> PX --> AU --> CTX --> AZ --> UC --> RLS
  RLS --> T1
  RLS --> T2
  AU --> GL
  PADM --> GL
  PADM -. "only via approved grant" .-> SUP
  SUP --> AZ
```

---

## 6. Inventory and valuation architecture

*Decision: ADR-004. Business rules: PRD §9A, BR-INV-01…12, VAL-01…15; FR-INV-01…10, FR-WHS-01…08; W-VAL.*

### 6.1 Conceptual data components (not a schema; tables are designed in 09)

| Component | Owner | Grain | Mutability | Purpose |
|---|---|---|---|---|
| **Stock ledger** | Inventory | One row per movement line: item, company, warehouse, bin?, in-transit?, ±quantity in base UoM, unit cost, value, **document date (effective date)**, **server posting timestamp**, valuation sequence, source document and line, reversal link, count date (stock count only) | **Append-only** | System of record for quantity (INV-01, BR-INV-01) |
| **Valuation state** | Valuation | **One row per item × company**: Q, V, AVG, last effective date, last valuation sequence, last outgoing sequence, source of last movement | Updated only under lock, by Valuation | Serialization point and current MWA (D-02, VAL-01/02) |
| **Cost calculation records** | Valuation | One per movement line: Q/V/AVG before and after, cost source (AVG, original PO price, original shipment cost, reversal-of), rounding residual, sequence, effective date, posting timestamp | **Append-only** | Reproducibility and explanation (VAL-13, VAL-15, UX-DET-05) |
| **Balance projection** | Inventory | One row per item × warehouse × bin (bin null when bins are not used): on-hand, reserved | Updated in the posting transaction | Fast availability; available = on-hand − reserved (FR-INV-02) |
| **In-transit projection** | Inventory | Per transfer line: dispatched, received, discrepancy quantities | Updated in the posting transaction | Transfer state (FR-WHS-02) |
| **Reservations** | Inventory | Per SO line × warehouse: quantity, consumed, status ACTIVE / CONSUMED / RELEASED / EXPIRED | Status transitions only | Allocation (FR-SAL-04, D-12, A-24) |
| **Count freezes** | Inventory | Per stock count × item × warehouse × bin | Created on freeze, closed on post or cancel | Movement block (FR-WHS-08, FR-INV-05) |
| **Idempotency records** | Shared (per module use) | Per tenant × actor × key: request fingerprint, outcome | Insert once | Replay safety (SD-06) |

**Company-level value, location-level quantity.** Quantity is tracked per location, but **value is tracked only per item × company**. Q in the valuation state equals the sum of on-hand over all warehouses and bins of the company plus in-transit. The value of stock at a location is derived for reporting as location quantity × AVG. This is what makes the weighted average company-wide by construction: there is no per-warehouse cost to drift.

### 6.2 The posting pipeline

All stock-affecting postings use **one engine**, `Inventory.postStockMovements`. That covers receipt, issue, adjustment, opening stock, stock-count variance, transfer dispatch, receipt and loss, bin move, shipment, purchase return, sales return and reversals. The engine runs inside the caller's unit of work and executes the check order fixed by SD-08 / VAL-05e.

```text
Pseudocode (explanatory only) — inside one database transaction, READ COMMITTED + explicit row locks

postStockMovements(tx, ctx, doc, lines, idempotencyKey):
  1  claimIdempotency(tx, ctx, key, fingerprint)        # unique insert; replay → return stored outcome
  2  lockDocument(doc) FOR UPDATE; assert version, status   # STALE_VERSION / INVALID_STATUS_TRANSITION
  3  lock company posting calendar row FOR SHARE;
     assert doc.date > lockDate                         # PERIOD_LOCKED   (BR-FIN-05)
  4  assert doc.date <= companyToday(company)           # FUTURE_DATED_STOCK_DOCUMENT (BR-INV-11, A-23)
  5  items = distinct(lines.item) sorted by item id
     states = Valuation.lockStates(company, items)      # SELECT … FOR UPDATE, deterministic order
  6  for each item: if doc.date < state.lastEffectiveDate
        → VALUATION_SEQUENCE_VIOLATION(item, latest date, source doc, earliest acceptable date)
                                                        # company-wide guard (BR-INV-12, VAL-05b)
  7  balances = lockBalances(lines.(item, warehouse, bin)) sorted   # FOR UPDATE
     assert no active freeze for those keys             # OPNAME_FREEZE_ACTIVE (FR-WHS-08)
  8  reservations (shipment only) = lock FOR UPDATE; assert ACTIVE and qty ≤ remaining
                                                        # RESERVATION_RELEASED (A-24)
  9  assert quantities: on-hand ≥ 0, reserved ≤ on-hand, available ≥ 0 where required
                                                        # INSUFFICIENT_STOCK / INSUFFICIENT_AVAILABLE_STOCK
 10  reversal only: assert state.lastOutgoingSeq < original.seq for incoming reversals
                                                        # REVERSAL_NOT_SAFE (VAL-11)
 11  Valuation.apply(states, movements per §9A)         # recalc AVG on incoming; outgoing at AVG or rule cost
     assert V ≥ 0 and consistent with Q                 # NEGATIVE_VALUE_PREVENTED
     write cost calculation records; advance sequence, lastEffectiveDate = max(…, doc.date)
 12  insert ledger rows (effective date, posting timestamp, sequence, unit cost, value)
 13  update balances / in-transit / reservations
 14  update document status, posted timestamp, version; number if financial (SD-04)
 15  Audit.record(…) (redacted); Jobs.enqueue(follow-ups) — same transaction
 16  store idempotency outcome
COMMIT  — or ROLLBACK on any failure: nothing is applied (SD-08)
```

### 6.3 Locking protocol and concurrency

**Global lock order.** Every transaction that takes several of these locks takes them in this order, which prevents deadlock cycles:

1. Company posting-calendar row (`FOR SHARE` for postings, `FOR UPDATE` when the period lock date is changed)
2. Document header rows (by id)
3. Valuation-state rows (by item id)
4. Balance rows (by item, warehouse, bin)
5. Reservation rows (by id)
6. Numbering counter row (financial documents only; last, so it is held briefly)

**Why row locks with READ COMMITTED instead of SERIALIZABLE.** SERIALIZABLE would detect conflicts but abort transactions late, after work was done, and it is harder to reason about for a hot item. Explicit `SELECT … FOR UPDATE` on the valuation-state and balance rows makes the serialization points visible, deterministic and testable. Constraint checks in step 9 happen **after** the locks are held, so concurrent transactions cannot both pass the check against the same stale value.

**Bounded waits.** A lock timeout bounds waiting (value in 11). On lock timeout, deadlock or serialization failure, the unit of work is rolled back and retried a small number of times with jitter. If it still fails, the caller receives `CONCURRENT_UPDATE`: retryable, nothing applied (SD-07). Idempotency keys make a client retry safe.

**Database backstops.** Check constraints on the balance projection (on-hand ≥ 0, 0 ≤ reserved ≤ on-hand) reject any write that the application checks failed to stop. Revoked UPDATE/DELETE grants and append-only triggers protect the ledger and cost records (PC-04).

### 6.4 How the company-wide moving weighted average stays consistent across warehouses

Take one item held in warehouses W1 (Surabaya) and W2 (Jakarta) of the same company.

```mermaid
%%{init: {'theme':'neutral'}}%%
sequenceDiagram
  autonumber
  participant R as Receipt at W1 (tx A)
  participant S as Shipment from W2 (tx B)
  participant VS as Valuation state<br/>(item × company)
  participant B1 as Balance W1
  participant B2 as Balance W2
  R->>VS: SELECT … FOR UPDATE
  activate VS
  S->>VS: SELECT … FOR UPDATE (waits)
  R->>R: guard: date ≥ lastEffectiveDate ✔
  R->>B1: lock, +10 on-hand
  R->>VS: Q, V, AVG recalculated (incoming)
  R-->>VS: COMMIT (lock released)
  deactivate VS
  activate VS
  S->>S: guard against the NEW lastEffectiveDate
  S->>B2: lock, check available, −4 on-hand
  S->>VS: issue at the NEW AVG, Q, V reduced
  S-->>VS: COMMIT
  deactivate VS
```

1. **One serialization point per item × company.** Every movement of the item in that company locks the same valuation-state row, whatever the warehouse, bin or in-transit position. Two postings of the same item in different warehouses therefore cannot interleave their valuation steps.
2. **The guard reads locked state.** The back-dating guard compares the document date with `lastEffectiveDate` on the **locked** row. No later-dated movement can commit between the check and the write, so the guard covers all of the company's warehouses, bins and in-transit stock (BR-INV-12, VAL-05b) without scanning the ledger.
3. **Outgoing cost is taken under the lock.** Outgoing movements are valued at the AVG read under the lock. An issue in W2 always uses the AVG that includes a receipt in W1 committed a moment earlier.
4. **Transfers move quantity, not value.** A dispatch decreases W1 and increases in-transit at the current AVG, and Q and V are unchanged. A receipt moves in-transit into W2 at the dispatch unit cost. Only a discrepancy loss changes Q and V (FR-WHS-02).
5. **Bin moves still take the lock.** Bin moves change no value, but they still take the valuation-state lock so the sequence guard and the future-date rule apply (FR-WHS-06).
6. **Different items do not block each other.** Postings of different items, or the same item in different companies, lock different rows and proceed in parallel.

**Trade-off: hot items.** A very popular item serializes all of its postings in that company. If one posting transaction holds the lock for 10–50 ms, the ceiling is roughly 20–100 postings per second for that one item and company. That is an estimate to be confirmed by load test, and comfortably above the per-item rate implied by the targets. Mitigations: keep transactions short, never do network I/O inside them (PC-08), and set lock timeouts (risk AR-02).

### 6.5 Preventing negative on-hand and available stock under concurrency

| Scenario | Mechanism |
|---|---|
| Two issues of the last 5 units from the same warehouse at the same time | Both lock the same balance row; the second sees the first's committed decrement and fails `INSUFFICIENT_STOCK` (or `INSUFFICIENT_AVAILABLE_STOCK` where reservations count) |
| SO confirmation reserving while a shipment consumes | Both lock the balance row; reservation computes available = on-hand − reserved after the lock (FR-SAL-04); shipment consumes its own ACTIVE reservation (A-24) |
| Reservation expiry job vs shipment of the same reservation | Both lock the reservation row; the first to commit wins; the other sees CONSUMED or EXPIRED and acts accordingly (`RESERVATION_RELEASED` for the shipment) |
| Stock-count freeze started while a movement posts | Freeze creation locks the valuation-state rows and then the balance rows of the frozen keys, in global order. A movement either commits before the freeze snapshot (and is in it) or sees the freeze and fails `OPNAME_FREEZE_ACTIVE` |
| Application bug bypasses a check | Database check constraints reject negative on-hand or reserved > on-hand |

### 6.6 Specific flows

| Flow | Architectural treatment |
|---|---|
| **Back-dated posting** | Rejected by the guard in step 6 with an explanation (UX-FDB-03): blocking item, latest date, source document and earliest acceptable date. The document number is shown only if the user may see it (US-INV-04-AC7). No re-costing, ever (VAL-05, BR-INV-12) |
| **Future-dated posting** | Rejected in step 4 using the **company** timezone (A-23); the date picker also disables future dates (UX-FRM-07), for convenience only |
| **Stock count (W17, FR-INV-05, PO rules 1–7)** | Freeze snapshot at freeze time. Counting, review and approval happen outside posting. The variance posts **dated the posting date** at the AVG current at posting. Ledger rows carry both the count date and the posting timestamp. Frozen keys stay frozen until posted or cancelled. The company-wide guard applies as for any posting |
| **Reversal** | Same quantity and unit cost as the original, opposite sign, linked to the original (VAL-08). Earlier cost records are never altered. Incoming reversals are blocked if any later outgoing movement exists (`REVERSAL_NOT_SAFE`, VAL-11), using `lastOutgoingSeq` on the locked state |
| **Purchase return / sales return** | Purchase return leaves at current AVG; the debit note uses the original price and the variance is reported. Sales return comes back at the original shipment cost (PRD §9A). The cost source is recorded in the cost calculation record |
| **Supplier price variance** | A supplier invoice price different from the receipt price creates a reported variance (PPV); it **does not revalue stock** (R-04) |
| **Opening stock** | The same engine with `COST_REQUIRED`; one opening stock per item × warehouse unless reversed (`OPENING_STOCK_EXISTS`) |

### 6.7 Reproducibility and reconciliation

- **Replay (VAL-15).** The daily integrity job, together with an on-demand replay, recomputes each item × company stream from the cost calculation records in sequence order. It asserts that recomputed Q, V and AVG equal the stored valuation state and that each record's before-values equal the previous record's after-values.
- **Ledger to balances (NFR-REL-04).** For each item × location, the sum of ledger quantity must equal the balance on-hand. For each item × company, the sum of on-hand plus in-transit must equal Q, and the sum of ledger value must equal V. AR/AP open items must equal counterparty balances.
- **Outcome handling.** Discrepancies raise an alert (NFR-MNT-02) and appear as control widgets (UX-DSH-05). Integrity results are visible to platform operators as **metadata only** (`platform.integrity.view`).
- **Test strategy.** Property-based tests generate random sequences of postings, reversals and transfers across warehouses and assert the invariants. The PRD §9A worked example (steps 1–8) is a fixed regression test.

### 6.8 Volume and history

The stock ledger, cost calculation records and audit records are **range-partitioned by time** (monthly is the working assumption). Indexes lead with `tenant_id` and `company_id` (NFR-PERF-02, NFR-PERF-06). Partitioning lets 7 years stay online, lets old partitions move to cheaper storage, and lets the maintenance role detach expired audit partitions after retention. Exact keys, partition size and indexes are Deliverable 09 work.

---

## 7. Approval architecture

| Aspect | Design |
|---|---|
| Policy | Approval matrix per document type × company with amount tiers and ≤ 3 sequential levels (D-06, BR-APR-01). Policies are **versioned**; an instance stores the policy version it started with (BR-APR-04) |
| Start | The document owner calls `Approvals.startApproval(docRef, amount, company)` **inside** the submit transaction. The amount is computed server-side from document totals. If the tier says auto-approve, the instance is complete at once |
| Decide | `decide` locks the instance and the document (version check), checks the approver's permission and scope, **SoD** (requester ≠ approver; one person cannot approve two levels, BR-APR-03, AZ-08) and the current level. It records actor, time, decision, comment, level and policy version. On the final approval it calls the owner's `ApprovableDocument.onApproved` in the **same transaction** |
| Invalidation | A material change after submission or approval invalidates the instance (`APPROVAL_INVALIDATED`, BR-APR-05); resubmission starts a new instance. Approvers must hold the permission, scope and limit **at decision time** (BR-APR-02) |
| Notifications | Enqueued in the same transaction (NOTIF-02); sent by the worker after commit |
| No parallel approvals | One active level at a time (D-06) |

---

## 8. Tax engine architecture

| Aspect | Design |
|---|---|
| Purity | `calculate(input)` is a pure, deterministic function. Input: company, tax date, item tax category, transaction type, counterparty class, PKP status, amounts, inclusive/exclusive flag. Output: tax code version, method, base, rate, tax amount, rounding detail. No I/O during calculation (PC-07) |
| Data | Tax codes with effective-dated versions (method, statutory rate, base factor as an **exact fraction** such as 11/12, specified percentage for FIXED_RATE) and a determination table (A-21). Versions used by any posted document are immutable (`TAX_VERSION_IMMUTABLE`, BR-TAX-05); changes create new versions, with no overlapping effective periods |
| Arithmetic | Decimal arithmetic end to end (never binary floating point). Fractions are applied exactly and then rounded to the currency minor unit (IDR 0 decimals, BR-TAX-08), per line by default |
| Determination guards | A non-PKP company yields no output-VAT code, and manual VAT codes are blocked on its sales documents (BR-TAX-09). Version selection uses the document's tax date (BR-TAX-06) |
| Snapshots | The owning document stores the full tax result on each line at posting (BR-TAX-10). Credit and debit notes reuse the **original line's** tax version. Posted documents and historical invoices are never recalculated (BR-TAX-11) |
| Drafts | Drafts recalculate when the tax date, lines, counterparty or rules change, and show which rule and version applied (BR-TAX-12, UX-FRM-05) |
| Disclaimer | 12 % × 11/12 is **seeded demo data** (S-03-3, S-03-7), not a universal rule. The system is not certified tax-compliance software |

---

## 9. Transaction and integration boundaries

*Decisions: ADR-005 (background processing), ADR-008 (file storage).*

### 9.1 Principles

1. **One business command = one database transaction.** Posting, approval decisions and status transitions are atomic.
2. **No network I/O inside a transaction (PC-08).** Email, object storage, breached-password checks and any external HTTP happen either before the transaction (preparation) or after commit (via jobs).
3. **Side effects are recorded, not performed, inside the transaction.** Follow-up work is enqueued as a job **in the same transaction**. The job queue lives in the same PostgreSQL database, so the job row commits or rolls back with the business change. The queue table therefore *is* the transactional outbox, and no separate broker or outbox relay is needed.
4. **Every job is idempotent and retry-safe** (NFR-REL-03). Handlers check whether their effect already exists before acting, and external sends carry a deduplication key.
5. **Commands accept idempotency keys** (SD-06). The key is claimed with a unique insert in the command's transaction. A concurrent duplicate waits on the unique index and then reads the stored outcome. A replay returns the original outcome without side effects.

### 9.2 Boundary catalog

| Operation | Transaction contents | After commit (jobs) | Failure behavior |
|---|---|---|---|
| Stock posting (any) | §6.2 steps 1–16 | Backorder allocation (W-ALLOC), notifications, reporting refresh triggers | All-or-nothing; `CONCURRENT_UPDATE` on unresolved contention |
| Financial posting (invoice, payment, note, refund, void, write-off) | Document, open items, allocations, tax snapshot, gapless number (SD-04), audit, idempotency | Notifications | All-or-nothing; probable-duplicate check runs before posting and needs second-person confirmation (FR-FIN-04) |
| Approval decision | Instance, decision, SoD checks, document transition via port, audit | Notify next approver or requester | Stale document → `STALE_VERSION`; SoD → `SOD_VIOLATION` |
| SO confirmation | Reservations per line (locks balances), backorder quantities, status, audit | Notifications | All-or-nothing |
| Period lock change | Posting calendar row `FOR UPDATE`, audit | — | Serializes with in-flight postings (§6.3) |
| MFA reset execution (Path T/P) | Delete TOTP secret, invalidate recovery codes, revoke all sessions and refresh tokens, cancel outstanding tokens, audit (MFA-07), atomically | Notifications to verified channels and to the previous email if it changed within 30 days (MFA-08) | All-or-nothing |
| Membership disable | Membership status, session revocation for that tenant (IAM-05), audit | Security notification | Immediate effect: the next request fails authentication or context resolution |
| Attachment upload | See §9.4 | Orphan sweeper | Object written first, metadata second |
| CSV import | Dry run: no writes. Commit: all rows in **one** transaction (all-or-nothing, FR-MDM-08) or a documented chunked-commit design if 11 sets limits beyond one transaction | Report file, notification | `IMPORT_VALIDATION_FAILED` refuses the commit if any row fails |
| Export | Request recorded (audit); job enqueued | Job re-checks permission (SY-03), builds file, uploads, notifies (NOTIF-03) | Job retries; the file expires after a retention window (value in 11) |

### 9.3 Background worker reliability

| Concern | Design |
|---|---|
| Queue | PostgreSQL-backed job queue library with row-level claiming (`SKIP LOCKED` style), retries with exponential backoff, maximum attempts, job keys for deduplication, scheduled (cron) jobs and named queues (§13) |
| Delivery semantics | At-least-once; handlers are idempotent |
| Poison jobs | After max attempts a job is marked failed, kept for inspection, alerted (NFR-MNT-02) and visible in an operator view |
| Quotas | Per-tenant concurrency and rate limits on heavy job types (exports, imports, reports) protect against noisy neighbors (NFR-PERF-07) |
| Scheduling | Cron jobs: reservation expiry (if enabled, FR-SAL-07), support-session expiry (FR-TEN-07; enforcement also happens per request), integrity checks (NFR-REL-04), secret scan (AUD-09), reporting refresh, orphan-object sweep, export-file expiry, audit retention purge (maintenance role) |
| Shutdown | Graceful: stop claiming, finish or release in-flight jobs |
| Separation | Long jobs never run on the API process, so interactive latency is protected |

### 9.4 Attachments, imports and exports

```text
Attachment upload (explanatory):
  1  API: authenticate, resolve context, authorize on the PARENT document (e.g., attach to PO)
  2  API: validate size and type allow-list (limits in 11); generate random object key under tenant prefix
  3  API: stream bytes to object storage (no DB transaction open)
  4  API: open transaction → insert attachment metadata (key, size, hash, type, uploader) + audit → commit
  5  If step 4 fails: the object is an orphan; the sweeper job deletes unreferenced objects after a grace period
Attachment download:
  API authorizes on the parent document → streams the object to the client (Content-Disposition: attachment)
  Downloads of RESTRICTED material are audited (NFR-SEC-11)
Removal: allowed only on non-posted documents (SD-12); audited
```

Imports and exports follow the same pattern: files move to and from object storage **outside** transactions, while database work happens in the transactions described in §9.2.

### 9.5 Notifications

Notifications are enqueued transactionally with the business change and rendered by the worker in the recipient's language (L10N-01). Email goes through the SMTP relay with retry and a deduplication key. Security notifications (NOTIF-06, MFA-08) go to verified channels. Notification bodies never contain secrets, tokens or links that grant access without authentication, except single-use invitation and reset links (lifetimes in 11). In-app notifications are rows read by the SPA.

---

## 10. Reporting architecture

*Decision: ADR-007.*

### 10.1 Options

| Option | Isolation from posting | Freshness | Complexity | RLS compatibility |
|---|---|---|---|---|
| A. Query operational tables directly from the API pool | Poor: long queries compete for connections | Real time | Lowest | Yes |
| B. Same database, **separate read pool and role**, statement timeouts, plus **job-maintained reporting tables** for heavy aggregates | Good for the MVP: bounded connections, bounded duration, no locks taken by readers (MVCC) | Real time for simple reports; "as of" for aggregates | Low | **Yes**: reporting tables are ordinary tables with `tenant_id` and RLS |
| C. Materialized views | Good | Refresh-based | Low–moderate | **No**: PostgreSQL cannot apply RLS policies to materialized views, so tenant filtering would rely on application code alone |
| D. Read replica | Best for heavy load | Replication lag | Moderate (extra DB to run, back up and monitor) | Yes |
| E. Separate warehouse / OLAP store with ETL | Best analytics | Batch | High | Separate model |

### 10.2 Decision

**Option B for the MVP; Option D is the documented scale step.** Materialized views are avoided for tenant data because they would bypass the RLS backstop.

| Report class | Access path |
|---|---|
| Lists and document-level reports (paged, filtered, sorted server-side; NFR-PERF-01) | Reporting pool queries on operational tables through module-published **security-invoker views**, so the querying role's RLS applies, with scope filters from the authorization service |
| Stock on hand, availability | Balance projection (already maintained transactionally) |
| Stock and valuation cards (FR-INV-08) | Ledger and cost records via indexed, partition-pruned queries; cost columns only with `view_cost` (BT-06) |
| Aging, dashboard KPIs, period summaries | **Reporting tables** refreshed by jobs (incremental where possible). Each dashboard shows "As of HH:MM (timezone)" (FR-RPT-05, UX-DSH-04) |
| Large reports and exports | Background jobs (FR-RPT-03); the permission re-check, masking and cost-column omission happen at execution time |

### 10.3 Guards

- The reporting pool is small and separate from the posting pool, so a slow report cannot starve postings.
- Reporting queries run read-only with a statement timeout (value in 11).
- Plain reads under MVCC take no row locks, so they never block postings.
- Exports require `data.export` or `audit.export` (only `AUDX` among auditors, approved OI-05-1). They respect scope, classification and masking, are audited, and never grant mutation rights.

**Scale step (not in the MVP).** If load tests show reporting contention, the reporting pool can be pointed at a streaming read replica without changing module code. Replica lag would be shown through the existing "as of" indicator.

---

## 11. Purchase-to-pay and order-to-cash architecture flows

### 11.1 Purchase-to-pay

```mermaid
%%{init: {'theme':'neutral'}}%%
sequenceDiagram
  autonumber
  actor PUR as Purchasing
  actor APP as Approver
  actor WH as Warehouse
  actor FIN as Finance
  participant PRO as Procurement
  participant APR as Approvals
  participant INV as Inventory engine
  participant VAL as Valuation
  participant FN as Finance Ops
  participant TX as Tax Engine
  participant JOB as Job queue
  PUR->>PRO: submit PO (idempotency key)
  PRO->>TX: calculate line tax (pure)
  PRO->>APR: startApproval(PO, amount, company)
  PRO->>JOB: enqueue approval notification (same tx)
  APP->>APR: decide(approve) — SoD, version check
  APR->>PRO: ApprovableDocument.onApproved (same tx)
  WH->>PRO: post goods receipt (partial)
  PRO->>INV: postStockMovements(receipt lines)
  INV->>VAL: lock state, guard, recalc AVG (incoming)
  INV-->>PRO: ledger + balances updated (same tx)
  PRO->>JOB: enqueue backorder allocation (W-ALLOC)
  FIN->>FN: register supplier invoice (matching)
  FN->>PRO: read receivable / received quantities
  FN->>TX: calculate and snapshot tax
  FN-->>FN: AP open item, price variance reported (no revaluation)
  FIN->>FN: post supplier payment (approval tier, duplicate check)
  FN-->>FN: allocate to open items
```

Workflows: W05–W09, W20–W22. Supplier ON_HOLD (A-22) is checked through MDM: it blocks PO submission and payment posting, not receipt against an approved PO, and every such receipt is audited.

### 11.2 Order-to-cash

```mermaid
%%{init: {'theme':'neutral'}}%%
sequenceDiagram
  autonumber
  actor SAL as Sales
  actor APP as Approver
  actor WH as Warehouse
  actor FIN as Finance
  participant SO as Sales
  participant CR as CreditExposure port
  participant APR as Approvals
  participant INV as Inventory engine
  participant VAL as Valuation
  participant FN as Finance Ops
  participant TX as Tax Engine
  SAL->>SO: create SO (server pricing, tax via Tax Engine)
  SO->>CR: credit exposure (implemented by Finance)
  SO->>APR: startApproval if discount or credit rule triggers
  APP->>APR: decide(approve)
  APR->>SO: onApproved
  SO->>INV: reserve(lines) — lock balances, min(qty, available)
  INV-->>SO: reserved + backordered quantities
  WH->>SO: pick, pack, post shipment
  SO->>INV: postStockMovements(shipment) — ACTIVE reservation required
  INV->>VAL: lock state, guard, issue at AVG (COGS)
  FIN->>FN: post sales invoice from shipped quantities (D-09)
  FN->>SO: read shipped / invoiced quantities
  FN->>TX: calculate and snapshot tax
  FIN->>FN: post customer payment, allocate
  FIN->>FN: credit note / refund (separate documents, BR-SAL-06)
```

Workflows: W12–W16, W19, W21, W22.

---

## 12. Security architecture

*Decisions: ADR-003 (authorization), ADR-006 (authentication and sessions). Detailed values (timeouts, lifetimes, thresholds) belong to Deliverable 11.*

### 12.1 Authentication and credentials

| Concern | Design | Requirements |
|---|---|---|
| Passwords | Adaptive hashing with **argon2id** (parameters in 11); breached-password screening at set and change time; throttling and lockout following current NIST SP 800-63B guidance | NFR-SEC-04 |
| Identity model | One global identity (email) with per-tenant memberships; one login and one MFA across tenants | IAM-02, IAM-07 |
| MFA | TOTP (RFC 6238) is mandatory for platform roles, Tenant Owner and Tenant Admin; tenants may enforce it for everyone (IAM-06). The TOTP secret is **encrypted at the application level** (authenticated encryption, key from the secret store, key id stored for rotation) because it must be recoverable to verify codes. The 10 recovery codes are stored **only as salted hashes** and shown once | MFA-01, MFA-02, NFR-SEC-11 |
| Step-up | Sensitive actions (role changes, MFA reset steps, support-access approval, bank-detail confirmation) require a recent MFA verification within the session (window in 11) | MFA-04/05, SUP-05 |

### 12.2 Session and refresh-token lifecycle

| Option | Revocation (IAM-05, MFA-07, NFR-SEC-05) | XSS exposure | Complexity |
|---|---|---|---|
| Stateless JWT access token + refresh token | Delayed until access-token expiry unless a deny-list is kept, which reintroduces server state | Depends on storage; tokens readable by JavaScript if kept in storage APIs | Moderate |
| **Server-side session with opaque tokens in HTTP-only cookies** | **Immediate**: delete or mark the session row | Tokens not readable by JavaScript | Low |

**Decision (ADR-006):** server-side sessions. Each session has an **idle timeout** and an **absolute timeout** (values in 11) and is identified by two opaque, high-entropy tokens, stored server-side **only as hashes**:

- **Access token** (short-lived cookie): presented on every API request. It is looked up in the session store, a single indexed read with no cache in the MVP (FR-IAM-03 requires no stale authorization beyond the request).
- **Refresh token** (longer-lived cookie restricted to the refresh path): exchanged for a new access token. **Rotated on every use.** Reuse of an already-rotated refresh token revokes the whole session family (theft detection).

| Event | Effect |
|---|---|
| Sign-out | Session revoked |
| Membership disabled | All sessions' access to that tenant revoked immediately (IAM-05) |
| Password change or reset | All other sessions revoked (NFR-SEC-05) |
| MFA reset (Path T or P) | All sessions and refresh tokens revoked in **every** tenant; outstanding tokens cancelled (MFA-07) |
| Recovery-code use | TOTP re-enrollment required before any data access (MFA-02) |

**Cookies** are `HttpOnly`, `Secure`, `SameSite=Lax` or stricter, and host-only. The SPA and API share one origin through the reverse proxy, so no cross-origin credentials are needed.

**CSRF:** state-changing requests require a custom request header plus an Origin/Referer check, on top of SameSite. **Tokens never appear** in URLs (except single-use invitation and reset links), logs, audit records or error reports (AUD-06).

### 12.3 MFA recovery and dual control

```text
Path T (tenant-assisted; MFA-03):   subject single-tenant, no administrative role anywhere, no pending
                                    invitation to another tenant (A-20) → TO/TA with tenant.mfa_reset.execute,
                                    identity verification recorded, cannot target self (AZ-08)
Path P (platform; MFA-04/05):       privileged or multi-tenant subject → operator A initiates + records
                                    verification; operator B (≠ A) approves; execution is atomic (MFA-07)
Enforcement point:                  IAM application service; path eligibility computed server-side at
                                    request AND execution time → MFA_RESET_PATH_P_REQUIRED (BT-11, BT-12)
```

Every step is idempotent, audited without secrets (MFA-10), rate-limited (MFA-09) and notified through verified channels. If the email changed within the last 30 days, the previous address is notified too (MFA-08, A-19).

### 12.4 Authorization (RBAC and scope)

- **One policy engine** in IAM evaluates the 05 permission catalog. The role-to-permission mapping is **code-defined configuration** generated from 05, because roles are predefined (D-07, AZ-06). It is versioned with the code and covered by tests that compare it with the 05 matrix.
- **Decision inputs:** actor (identity, membership, role assignments with scopes, support-session mode), permission, and target (tenant, company, branch, warehouse, loaded from the record), plus document context for SoD and approval limits.
- **Order of evaluation** (05 §1.4): authenticated → tenant context valid → tenant state → permission granted in a scope covering the target → SoD and self-assignment rules (AZ-08, AZ-10) → approval limits. Any failure gives `FORBIDDEN`, or `NOT_FOUND` when the target is out of scope (BR-TEN-06).
- **List queries** use `scopeFilter(actor, permission)`, which returns the set of companies, branches and warehouses where the permission is held, applied as query predicates.
- **Field-level rules.** Cost fields are omitted, not blanked, without `view_cost` (BT-06). RESTRICTED fields are masked unless `restricted_data.reveal` is held and the reveal is audited (UX-SEC-06).

### 12.5 Audit logging, redaction and classification

```mermaid
%%{init: {'theme':'neutral'}}%%
flowchart LR
  UC["Use case<br/>(in transaction)"] --> AW["Audit writer"]
  AW --> AL["Allow-list serializer<br/>per entity type (AUD-08)"]
  AL --> CL["Classification catalog<br/>SECRET / RESTRICTED /<br/>CONFIDENTIAL / INTERNAL"]
  CL --> RD["Redaction / masking<br/>SECRET never written (AUD-06)<br/>RESTRICTED masked"]
  RD --> AR[("Audit records<br/>append-only, partitioned")]
  LOG["Application logs"] --> LR["Logger redaction<br/>(same catalog)"]
  LR --> SINK["Log sink"]
  SCAN["Daily secret-pattern scan<br/>(AUD-09)"] -.-> AR
  SCAN -.-> SINK
```

- **Same transaction.** Audit records are written in the same transaction as the change, so an audited change cannot commit without its record (SD-05, BR-AUD-01).
- **Never stored:** passwords (any form), access, refresh and ID tokens, session cookies or IDs, MFA/TOTP secrets, recovery codes, API keys and other credentials. The serializer allow-lists fields per entity rather than deny-listing them (AUD-06, AUD-08). Logs use the same classification catalog for redaction (NFR-MNT-01).
- **Immutability.** The runtime role holds INSERT and SELECT only, and a trigger rejects UPDATE and DELETE. Retention purge runs as a maintenance job that drops whole expired partitions and is itself audited (AUD-03, AUD-05).
- **Masked export** for `AUDX` and holders of `audit.export` (AUD-10).

### 12.6 Rate limiting, secrets and encryption

| Concern | Design | Requirements |
|---|---|---|
| Rate limiting | Per IP, per identity and per tenant buckets on authentication, MFA, recovery, exports and reports. Counters are stored **in PostgreSQL**, so limits hold across API replicas without adding a cache (NFR-PERF-04). Exceeding a limit returns `RATE_LIMITED`. A cache-backed store is a scale step only if measurements require it | NFR-SEC-07, NFR-PERF-07, MFA-09 |
| Secrets | Injected at process start from the hosting platform's secret store (environment or mounted files). Never in the repository, the client bundle, logs or audit. Local development uses non-production values only. Rotation: database credentials, SMTP credentials, object-storage keys and the TOTP encryption key (versioned key id allows re-encryption) | NFR-SEC-08 |
| In transit | TLS at the edge; TLS from application to PostgreSQL, object storage and SMTP | NFR-SEC-09 |
| At rest | Encrypted database storage and backups (platform-provided), server-side encryption for object storage, and application-level encryption for SECRET-class values that must be recoverable (TOTP secrets) | NFR-SEC-09, NFR-SEC-11 |
| Headers | Strict CSP (no inline script), HSTS, `X-Content-Type-Options`, frame denial, `Referrer-Policy` | NFR-SEC-06 |
| Input and output | Schema validation at the HTTP adapter (type, range); reference, scope and state checks in use cases; output encoding by the UI framework; CSV exports neutralize formula-injection prefixes | NFR-SEC-06 |
| Verification target | OWASP ASVS Level 2 (NFR-SEC-10) | NFR-SEC-10 |

### 12.7 Tenant-approved support access

See §5.6. The architectural guarantees are: no standing access (AZ-09), a time limit checked per request, read-only by default, write mode never covering approvals, MFA reset or role changes, full "on behalf of" audit, a persistent banner, and Owner revocation at any time (BT-09).

---

## 13. Technology stack evaluation

Versions are **not pinned here**. Exact versions, licences and the dependency manifest are fixed in Deliverable 12, using then-current supported releases. Each row states the architectural reason for the dependency (K-04).

### 13.1 Frontend

| Need | Recommendation | Alternatives considered | Reason |
|---|---|---|---|
| UI library | **React** with **TypeScript** | Vue, Svelte | PO direction; mature ecosystem for accessible enterprise UIs; typed contracts shared with the backend |
| Build tool | **Vite** | Webpack, Next.js | Fast builds for a static SPA. Server-side rendering is not needed: an authenticated enterprise app with no SEO requirement |
| Styling | **Tailwind CSS** with the default colour palette **replaced** by the 07 tokens (white, black and `ink.*` opacity steps only) and arbitrary colour values banned by lint | CSS Modules, CSS-in-JS | Enforces the monochrome system mechanically (UX-TOK-01…08, UX-PRN-01): a coloured class cannot be written because it does not exist |
| Accessible primitives | **Radix UI** primitives (unstyled) for dialogs, menus, popovers, tabs and comboboxes | Hand-built, other headless libraries | Keyboard and ARIA behavior for WCAG 2.2 AA (UX-A11Y-01…07) without imposing visual style |
| Server state | **TanStack Query** | SWR, Redux Toolkit Query | Caching, request deduplication, retries and invalidation; works naturally with server-side pagination |
| Tables | **TanStack Table** (headless) | AG Grid, MUI Data Grid | Server-side pagination, sorting and filtering, column resize and reorder (UX-TBL-01…10) with full control of monochrome rendering |
| Forms | **React Hook Form** + **Zod** schemas | Formik | Performant line-item grids (UX-FRM-03); Zod schemas shared with the API for early feedback, while the server remains authoritative |
| Routing | **React Router** | TanStack Router | Mature, role-based route guards are for UX only (AZ-04) |
| i18n and formatting | **i18next** for strings (EN default, ID); the platform **Intl** API for numbers, currency and dates in the company locale and timezone | FormatJS | L10N-01…05, UX-L10N-01…04 |
| Charts | Chosen in 12 under UX-CHT-01…06 (monochrome; series distinguished by pattern, dash and markers, never hue) | — | Requirement-driven pick; must support patterns and accessible fallback tables |

### 13.2 Backend

| Need | Recommendation | Alternatives considered | Reason |
|---|---|---|---|
| Runtime | **Node.js** (active LTS line at implementation time) with **TypeScript** (strict) | Deno, Bun | PO direction; one language across the stack |
| HTTP framework | **Fastify** (ADR-009) | **Express 5** (acceptable fallback), NestJS | Fastify provides built-in structured logging (pino), request lifecycle hooks for authentication, context and audit, plugin encapsulation per module, and schema-based validation. Express 5 is mature and fixes async error handling, but needs more assembled middleware. NestJS adds a DI and decorator framework that the module rules (§4) do not need. The HTTP layer is a thin adapter, so switching framework has a low architectural cost |
| Validation | **Zod** at the HTTP adapter (shared with the frontend) | Joi, class-validator, JSON Schema only | One schema language for both tiers; typed inference |
| Database access | **Kysely** (type-safe SQL query builder) on the **node-postgres** driver (ADR-009) | Prisma, Drizzle, TypeORM, raw SQL | The architecture depends on explicit SQL features: `SELECT … FOR UPDATE` in a deterministic order, transaction-local settings for RLS, partitioned tables, check constraints and security-invoker views. Kysely keeps SQL visible and typed, with no separate query engine. Prisma makes transaction-local RLS context and fine-grained locking awkward. Drizzle is a viable alternative |
| Migrations | **Versioned, forward-only migrations** written as SQL through Kysely's migrator; RLS policies, grants, triggers and partitions all live in migrations | Dedicated migration tools (node-pg-migrate, dbmate) | One toolchain; reviewable DDL. The detailed approach belongs to 09 |
| Decimal arithmetic | **decimal.js** (ADR-011); PostgreSQL `NUMERIC` for storage | Integers of minor units only | Money in IDR has 0 decimals, but AVG, quantities with UoM precision and exact tax fractions (11/12) need arbitrary-precision decimals. Binary floating point is prohibited |
| Time zones | **Luxon** (IANA zones) for company-timezone calendar logic; UTC storage (ADR-011) | date-fns-tz, native Temporal (adopt later if mature in the chosen runtime) | Correct "today in company timezone" for BR-INV-11, BR-FIN-05 and aging (A-23) |
| Password hashing | **argon2id** via the maintained Node binding | bcrypt, scrypt | OWASP-recommended memory-hard algorithm |
| TOTP | A maintained RFC 6238 library (final pick in 12) | — | Standard algorithm; no custom crypto |
| Authorization | **In-house policy module** generated from the 05 catalog | CASL, Casbin, OPA | Predefined roles and a 4-level scope model are small and specific. A general engine would add a second policy language without reducing the work of scope filtering |
| Rate limiting | **rate-limiter-flexible** with its PostgreSQL store | In-memory (breaks across replicas), Redis store | Works across replicas without new infrastructure |
| Email | **Nodemailer** over SMTP | Provider SDKs | Provider-neutral; any SMTP relay works |

### 13.3 Data and infrastructure

| Need | Recommendation | Reason |
|---|---|---|
| Database | **PostgreSQL**, a currently supported major version, **15 or later** (needed for security-invoker views). Exact version pinned in 12 | RLS, partitioning, `NUMERIC`, `SKIP LOCKED`, mature tooling |
| Background jobs | **Graphile Worker** (ADR-005). Alternative: **pg-boss**, whose in-transaction enqueue option is a recent addition; confirm the version before choosing it | PostgreSQL-backed, so no broker. Jobs can be added **from SQL inside the business transaction** (transactional outbox). Supports retries with backoff, job keys for deduplication, named serial queues and cron scheduling |
| Cache | **None in the MVP** | No requirement needs one. Sessions, rate limits and queues live in PostgreSQL. Adding a cache would be a measured scale step |
| File storage | **S3-compatible object storage**, private buckets (ADR-008). Managed service in staging and production-like environments; a maintained S3-compatible emulator locally | MinIO Community Edition is no longer maintained upstream (maintenance mode December 2025, repository archived February 2026), so the local emulator is chosen in 12 from maintained options |
| Logging | **pino** structured JSON (built into Fastify) with redaction paths from the classification catalog; correlation IDs per request and job | NFR-MNT-01 |
| Metrics and health | Prometheus-format metrics endpoint (internal only) via **prom-client**: request rates, latencies, DB pool, job queue depth, failures, integrity-check results. Liveness and readiness endpoints | NFR-MNT-02 |
| Error tracking | Optional; any service must apply the same scrubbing rules | Not required for the MVP |
| Feature flags | Database-backed flags (global and per tenant), managed through `platform.tenant.configure` | NFR-MNT-03 without a third-party service |
| Testing | **Vitest** (unit and integration); **Testcontainers** with real PostgreSQL (RLS, locks and constraints tested for real); **fast-check** property-based tests for valuation and ledger invariants; **Playwright** end to end with **axe-core** accessibility checks; **k6** load tests to back any capacity claim | NFR-SEC-03 (IDOR suites BT-01…12), VAL-15, NFR-USA-04, PRD §12.3 claim policy |
| Repository | One monorepo with packages: `web`, `server` (API and worker entry points), `shared` (Zod schemas, error codes, types). Boundary lint via **dependency-cruiser** | Shared contracts; enforcement of PC-01…12 |
| Containers | One OCI image for `server` (API or worker selected by command) and one static image or bundle for `web`; Compose for local orchestration. Described only; **not created** in this deliverable | Reproducible environments |

**Dependency budget.** Anything not listed above needs a short justification at review time. In particular, the MVP introduces no message broker, no Redis, no search engine, no GraphQL layer and no workflow engine.

---

## 14. Deployment architecture

*Decision: ADR-012. Nothing is deployed by this deliverable.*

### 14.1 Environments

| Environment | Purpose | Composition | Data |
|---|---|---|---|
| **Local development** | Developer loop | API and worker run natively with hot reload; PostgreSQL, an S3-compatible emulator and a local SMTP catcher run in containers via Compose | Seed script with demo tenants (S-03-3, S-03-7 defaults) |
| **Automated testing (CI)** | Every change | Ephemeral PostgreSQL via Testcontainers; unit, integration, boundary (BT-01…12), property and end-to-end suites; dependency-boundary and colour-token lint; secret scanning | Synthetic fixtures; destroyed after the run |
| **Staging / demo** | Review and demonstration | Same topology as production-like, smaller sizes; demo banner noting portfolio status and the tax disclaimer | Seeded demo data; resettable |
| **Production-like portfolio** | Public portfolio deployment and load tests | Reverse proxy, **2 API instances** (to demonstrate statelessness, NFR-PERF-04), 1 worker, managed PostgreSQL, managed object storage, SMTP relay | Demo tenants only; no real customer data (D-01) |

### 14.2 Production-like topology

```mermaid
%%{init: {'theme':'neutral'}}%%
flowchart TB
  U["Users (browsers)"] -- "HTTPS 443" --> RP
  subgraph Host["Container host (VM or container platform)"]
    RP["Reverse proxy<br/>TLS certificates (automatic),<br/>headers, static SPA"]
    A1["API instance 1"]
    A2["API instance 2"]
    W1["Worker instance"]
  end
  subgraph Managed["Managed services"]
    DB[("PostgreSQL primary<br/>encrypted storage,<br/>automated backups / PITR")]
    BK[("Backup storage<br/>(separate bucket / account)")]
    S3[("Object storage<br/>private buckets")]
    SM["Secret store"]
    MT["SMTP relay"]
    LG["Log and metrics sink<br/>+ alerting"]
  end
  RP --> A1
  RP --> A2
  A1 --> DB
  A2 --> DB
  W1 --> DB
  A1 --> S3
  A2 --> S3
  W1 --> S3
  W1 --> MT
  DB -. "automated backups +<br/>nightly logical dump" .-> BK
  SM -. "secrets at start" .-> A1
  SM -. "secrets at start" .-> A2
  SM -. "secrets at start" .-> W1
  A1 -. "logs, metrics" .-> LG
  A2 -. "logs, metrics" .-> LG
  W1 -. "logs, metrics" .-> LG
```

| Element | Proposal |
|---|---|
| Web hosting | Static SPA assets served by the reverse proxy (or a static host or CDN later); long cache for hashed assets, no cache for `index.html` |
| API hosting | Containers behind the reverse proxy; health-checked; rolling restarts |
| PostgreSQL | Managed service preferred (encrypted storage, automated backups, point-in-time recovery where offered). Self-hosting is possible but adds operational duties |
| Background worker | Separate container from the same image; scaled independently |
| File storage | Managed S3-compatible service; private buckets; server-side encryption; versioning on the attachments bucket |
| Reverse proxy | **Caddy** (automatic certificate management, simple configuration) or the platform's managed edge |
| Configuration and secrets | Twelve-factor environment configuration; secrets from the secret store; no secrets in images |
| Backup and restore | Automated managed backups plus a nightly logical dump to separate storage. Object storage versioning. A **documented restore procedure and restore drill** (NFR-REL-05, P4 gate). After a restore, run the integrity checks (§6.7) before declaring success. No RPO/RTO commitment (D-01) |
| Monitoring | Structured logs to a sink; metrics scraped internally; alerts for job failures, integrity-check failures, error-rate spikes, database saturation and backup failures |
| Migrations | Run as a separate one-off step with the migration role before the new version starts. Backward-compatible (expand, then contract) changes allow rolling deploys |

Hosting vendors are not selected here; the selection, with cost, belongs to Deliverable 12.

---

## 15. Architecture traceability

### 15.1 Requirement groups → owning module

| FR group (03) | Owning module | Notes |
|---|---|---|
| FR-ORG-01…07, FR-TEN-07 | Tenancy & Organization (support grant) + IAM (support principal) | Platform paths use `app_platform` (§5.5) |
| FR-MDM-01…10 | Master Data | FR-MDM-05 tax configuration lives in the Tax Engine |
| FR-INV-01…10 | Inventory & Warehouse; FR-INV-07 in Valuation | Single posting engine (§6.2) |
| FR-WHS-01 | Procurement (calls the posting engine) | §4.1 placement note |
| FR-WHS-02, FR-WHS-06…08 | Inventory & Warehouse | Transfers, bins, handheld screens, freeze |
| FR-WHS-03…05 | Sales (calls the posting engine) | Pick, pack, shipment |
| FR-SUP-01…03, FR-SUP-05 | Master Data (parties) | FR-SUP-04 statement in Finance |
| FR-PUR-01…06, FR-PUR-08 | Procurement | — |
| FR-PUR-07, FR-PUR-09 | Finance (supplier invoice); Reporting (purchasing reports) | §4.1 placement note |
| FR-SAL-01…09 | Sales | Credit check via `CreditExposure` port |
| FR-CUS-01, FR-CUS-04 | Master Data | FR-CUS-02 check in Sales via port; FR-CUS-03 in Finance |
| FR-FIN-01…13 | Finance Operations; FR-FIN-12 state in Organization (posting calendar) | FR-FIN-13 rendered by Reporting |
| FR-FIN-14 | Tax Engine (calculation) + document owners (snapshot) | §8 |
| FR-RPT-01…06 | Reporting | §10 |
| FR-IAM-01…10, FR-MFA-01…10 | IAM | §12 |
| FR-AUD-01…10 | Audit | §12.5 |
| FR-L10N-01…09 | Shared kernel (clock, formatting), Organization (company locale and timezone, identifiers), SPA (i18n) | ADR-011 |
| FR-NOTIF-01…07 | Notifications (via Background Jobs) | §9.5 |
| FR-NFR-* | Cross-cutting; see §16 | — |

### 15.2 Architecture decisions → requirements

| Decision | PRD / NFR | FR | Business rules | Workflows | UX |
|---|---|---|---|---|---|
| [ADR-001](architecture-decisions/ADR-001-architecture-style.md) Modular monolith | NFR-PERF-04, NFR-MNT-01…06, D-01 | All (atomic cross-module posting) | BR-REL-01 | W-P2P, W-O2C | — |
| [ADR-002](architecture-decisions/ADR-002-multi-tenant-isolation.md) Shared schema + RLS | NFR-SEC-01…03, PRD §12.3 | FR-ORG-01, FR-ORG-04, FR-ORG-06, FR-TEN-07 | BR-TEN-01…07 | W01, W24, W25 | UX-SEC-04, UX-SEC-05, UX-SEC-07 |
| [ADR-003](architecture-decisions/ADR-003-data-access-and-authorization.md) Data access and authorization | NFR-SEC-02/03/11, IAM-03/04 | FR-IAM-03/04/08, FR-RPT-03, FR-AUD-07 | BR-TEN-02/06/08/09, BR-APR-02/03 | W03 | UX-LAY-06, UX-SEC-06 |
| [ADR-004](architecture-decisions/ADR-004-inventory-ledger-and-valuation.md) Ledger and valuation consistency | INV-01/07/10, NFR-REL-01/04, NFR-PERF-06 | FR-INV-01…08, FR-INV-10, FR-WHS-01/02/05/06/08, FR-PUR-08, FR-SAL-04/09 | BR-INV-01…12, VAL-01…15 | W-VAL, W07, W10, W11, W14, W17…W20 | UX-FDB-03, UX-DET-04, UX-DET-05, UX-FRM-07 |
| [ADR-005](architecture-decisions/ADR-005-background-processing.md) PostgreSQL job queue as outbox | NFR-REL-02/03, NFR-PERF-03/07 | FR-RPT-03, FR-MDM-08, FR-SAL-05/07, FR-NOTIF-01…07, FR-AUD-09 | BR-REL-02 | W-ALLOC, W12 | UX-FDB-07 |
| [ADR-006](architecture-decisions/ADR-006-authentication-and-sessions.md) Server-side sessions | NFR-SEC-04/05, IAM-05/06, MFA-01…10 | FR-IAM-02/05/06/09, FR-MFA-01…10 | — | W03, W23 | UX-SEC-01…03 |
| [ADR-007](architecture-decisions/ADR-007-reporting-strategy.md) Reporting | NFR-PERF-01/05, RPT-01…06 | FR-RPT-01…06, FR-INV-08, FR-FIN-13, FR-PUR-09 | — | — | UX-DSH-01…05, UX-TBL-01, UX-TBL-10 |
| [ADR-008](architecture-decisions/ADR-008-file-storage.md) File storage | NFR-SEC-09/11 | FR-ORG-06, FR-RPT-03, FR-MDM-08, FR-AUD-10 | — | W25 | UX-FRM-10 |
| [ADR-009](architecture-decisions/ADR-009-backend-framework-and-data-access.md) Fastify + Kysely | NFR-MNT-01, NFR-SEC-06 | All server FRs | BR-REL-01…03 | — | — |
| [ADR-010](architecture-decisions/ADR-010-frontend-stack-and-monochrome-enforcement.md) Frontend stack | NFR-USA-01…06, PRD §11 | FR-WHS-07, FR-L10N-01/03 | — | — | UX-PRN-01…05, UX-TOK-01…08, UX-A11Y-01…07, UX-RSP-01…05 |
| [ADR-011](architecture-decisions/ADR-011-decimal-arithmetic-and-time.md) Decimal and time | L10N-02…05, D-03, D-04 | FR-FIN-14, FR-INV-07, FR-L10N-02/04/09 | BR-TAX-07/08, BR-INV-11, BR-FIN-05 | W-VAL | UX-L10N-03 |
| [ADR-012](architecture-decisions/ADR-012-deployment-topology.md) Deployment topology | NFR-REL-05, NFR-PERF-04, NFR-SEC-08/09, NFR-MNT-02…04 | — | — | — | — |

### 15.3 Critical business rules → enforcement points

"Backstop" means a second, independent mechanism that would catch a failure of the primary one.

| Rule(s) | Primary enforcement point | Backstop | Verification |
|---|---|---|---|
| BR-TEN-01 (server-set tenant) | `withTenantTransaction` sets context from the resolved membership; repositories stamp `tenant_id` | RLS `WITH CHECK` rejects rows for another tenant | BT-07 |
| BR-TEN-02, BR-TEN-06 (IDs are selectors; uniform not-found) | Context resolution (L3) and authorization (L4) | RLS hides other tenants' rows | BT-01…05 |
| BR-TEN-03, BR-TEN-04 (no cross-tenant or cross-company references) | Use-case validation (CV-01, CV-02) | Composite foreign keys with `tenant_id` and `company_id` (L7) | BT-01, BT-02, integration tests |
| BR-TEN-05 (suspended tenant) | Authorization: tenant state overrides grants (AZ-07); worker obeys SY-05 | — | BT-08 |
| BR-TEN-07 (support access) | Support grant check per request; support principal permission set | Audit "on behalf of"; expiry job | BT-09 |
| BR-TEN-08, BR-TEN-09 (branch scope includes warehouses; BU grants nothing) | Scope resolver in IAM | — | BT-03, BT-04 |
| AZ-08, BR-APR-03 (SoD) | Approvals `decide` and the MFA-reset services | Audit | BT-10, BT-12 |
| AZ-10 (no self-role assignment) | IAM `assignRole`: actor ≠ subject membership → `SELF_ROLE_ASSIGNMENT_PROHIBITED` | Audit | US-IAM-02-AC5 |
| BR-INV-01, BR-INV-02 (movements only via posted documents; immutable) | Posting engine is the only writer (PC-02) | INSERT/SELECT-only grants and append-only trigger (PC-04) | Grant tests in CI |
| BR-INV-03, BR-INV-04 (no negative stock or value; reservation ≤ available) | Engine step 9 after row locks (§6.3) | Check constraints on balances | Concurrency tests (§6.5) |
| BR-INV-05, BR-INV-06, BR-INV-08, BR-INV-10 (posting effects, transfers, no cross-company transfer, bin moves) | Engine movement rules per document type | Composite FKs (same company) | Integration tests |
| BR-INV-07 (serialization) | Global lock order (§6.3) | Retry → `CONCURRENT_UPDATE` | Parallel posting tests |
| BR-INV-09, VAL-01…15 (MWA per §9A) | Valuation module under the item × company lock | Daily replay (VAL-15) and reconciliation | Property tests; §9A worked example |
| BR-INV-11 (no future dates) | Engine step 4 with company "today" (A-23) | UI date picker (convenience only) | Day-boundary tests for Asia/Jakarta, Makassar, Jayapura |
| BR-INV-12, VAL-05b (company-wide back-dating guard) | Engine step 6 against the **locked** valuation state | Replay detects any sequence anomaly | Multi-warehouse concurrency tests |
| VAL-08, VAL-11 (reversals) | Engine step 10 using `lastOutgoingSeq` | Replay | Reversal tests |
| BR-PUR-01…03, BR-PUR-05, A-22 | Procurement use cases with MDM supplier checks; FR-PUR-05 over-receipt check in the engine call | — | Story ACs (US-PUR-*) |
| BR-PUR-04, BR-SAL-06, BR-FIN-06…08 (separate linked records; no GL) | Separate document types in Finance; note limits checked at posting | Foreign keys to source documents | Story ACs (US-FIN-*) |
| BR-SAL-01…05 (server pricing, snapshots, atomic reservation, cancellation release) | Sales use cases; reservation in the confirm transaction | Balance check constraints | US-SAL-* ACs |
| BR-SAL-07 (invoice ≤ shipped − invoiced) | Finance reads shipped quantities under lock at posting | — | US-FIN-* ACs |
| A-24 (ACTIVE reservation for shipment) | Engine step 8 | Reservation status machine | US-SAL / US-WHS ACs |
| BR-FIN-01…04 (allocation limits, balances, idempotency, reversal-only corrections) | Finance posting services | Idempotency unique index; open-item check constraints (09) | US-FIN-* ACs |
| BR-FIN-05 (period lock) | Engine and Finance step 3 with posting-calendar `FOR SHARE` | Lock change takes `FOR UPDATE` (no race) | Integration tests |
| BR-APR-01…05 | Approvals module (§7) | Audit with policy version | BT-10; US-PUR/SAL approval ACs |
| BR-TAX-01…12 | Tax Engine (pure) + snapshot on documents | Immutability trigger on used versions (`TAX_VERSION_IMMUTABLE`) | Calculation test tables; snapshot tests |
| BR-REL-01 (atomic posting) | One unit of work per command (§4.3) | Database transaction | Fault-injection tests (failure mid-posting leaves no trace) |
| BR-REL-02 (idempotency) | Idempotency claim (§9.1) | Unique index | Replay tests |
| BR-REL-03 (illegal transitions) | Domain state machines (06) | Version check (`STALE_VERSION`) | Transition table tests |
| BR-AUD-01, AUD-03, AUD-06…08 | Audit writer in the same transaction, with allow-list redaction | Append-only grants and trigger; daily secret scan (AUD-09) | Audit content tests (no secrets) |
| MFA-03…07 | IAM reset services; path eligibility checked at request and execution | Audit; notifications | BT-11, BT-12; US-MFA-* ACs |
| IAM-05, NFR-SEC-05 (revocation) | Session store deletion/marking in the same transaction as the trigger event | Short access-token lifetime | Session tests |

---

## 16. Quality attributes, risks and mitigations

### 16.1 Quality attribute mapping

| Attribute | Requirements | Architectural tactics | How it will be verified (later deliverables) |
|---|---|---|---|
| **Security** | NFR-SEC-01…11, AUD-06…08, MFA-01…10 | Defense in depth L1–L8 (§5.3); server-side sessions; argon2id; encrypted TOTP secrets; allow-list audit; least-privilege DB roles; secret store; CSP | BT-01…12 suites, ASVS L2 checklist, secret scans, dependency audit |
| **Reliability** | NFR-REL-01…06 | Atomic units of work; row-lock protocol; idempotency; transactional enqueue; retry-safe jobs; daily integrity replay; tested restore | Fault-injection, concurrency and replay tests; restore drill |
| **Maintainability** | NFR-MNT-01…06 | Modular monolith with enforced boundaries; ports; one language; ADRs; versioned migrations; feature flags | Boundary lint in CI; test pyramid report |
| **Performance** | NFR-PERF-01…03, NFR-PERF-05 | Server-side paging everywhere; balance projections; short posting transactions; separate reporting pool; background jobs for heavy work; partition pruning | Load tests (k6) against PRD §12.3 targets; latency targets from 11. **No claim before measurement** |
| **Scalability** | NFR-PERF-04, NFR-PERF-06, NFR-PERF-07 | Stateless API replicas; independent worker scaling; tenant-leading keys; time partitions; quotas; documented scale steps (replica, cache, tenant sharding) | Two-instance deployment; load test at 10-tenant target; 100-tenant scenario documented, not proven |
| **Auditability** | AUD-01…10, NFR-REL-06, VAL-13 | Same-transaction audit; append-only ledgers and cost records; status history; "on behalf of" support audit | Audit completeness tests per operation |
| **Accessibility** | NFR-USA-04, UX-A11Y-01…07 | Radix primitives; monochrome tokens with contrast ≥ 4.5:1; keyboard-first grids | axe-core in Playwright; manual WCAG 2.2 AA audit |
| **Operational simplicity** | D-01, K-04 | One database, one image, two process types, no broker or cache; managed services where possible | Runbook review; restore drill time recorded |

### 16.2 Risks

| ID | Risk | Likelihood / impact | Mitigation |
|---|---|---|---|
| AR-01 | Tenant- or scope-isolation defect (missing scope filter, new endpoint without authorization) | Medium / Critical | L4–L7 layers; RLS backstop; BT suites generated per resource; endpoint registry test asserting every route declares a permission |
| AR-02 | Hot-item contention: many concurrent postings of one item in one company serialize | Low–medium / Medium | Short transactions, no network I/O inside (PC-08), lock timeouts, retries, load test with a skewed item distribution |
| AR-03 | History volume (≈ 1.3 billion movements over 7 years at 10 tenants; ≈ 13 billion at 100) | Medium / High at the 100-tenant scenario | Monthly partitions, tenant-leading indexes, archive tiering, read replica; tenant sharding as a later option (keys already tenant-leading) |
| AR-04 | RLS misconfiguration (runtime role owns tables, `BYPASSRLS`, a new table without a policy) | Medium / Critical | CI check: every tenant-owned table has RLS **enabled and forced** with a policy; startup self-check of role attributes; migrations reviewed |
| AR-05 | Large all-or-nothing imports hold long transactions | Medium / Medium | Row limits (11); staging table plus one short apply transaction (AI-03); opening stock imported as a **draft** document, not posted |
| AR-06 | Job queue in the same database adds load | Low / Medium | Separate pool; monitor queue depth; quotas; a dedicated queue database is a scale step |
| AR-07 | Per-request session lookup cost | Low / Low | Indexed hashed-token lookup; measure first. A cache would weaken immediate revocation, so it is not adopted |
| AR-08 | Single database primary is a single point of failure | Medium / High for availability | Accepted for portfolio scope (no SLA, D-01); managed HA optional; tested restore |
| AR-09 | Dependency maintenance changes (for example, MinIO Community Edition archived in 2026) | Medium / Low–medium | Standard protocols behind adapters (S3 API, SMTP, SQL); dependency review in 12; pinned versions |
| AR-10 | Company-wide back-dating guard rejects legitimate late paperwork across warehouses | Medium / Medium (business) | Accepted rule (R-03); clear error with earliest acceptable date (UX-FDB-03); operational guidance to post promptly |
| AR-11 | Gapless number counter contention for financial documents | Low / Low | Counter locked last and held briefly; financial document volume is low |
| AR-12 | Timezone or day-boundary errors (WIB/WITA/WIT) | Medium / Medium | Single company-clock service (ADR-011); boundary tests at 23:59/00:00 local in each zone |
| AR-13 | Portfolio material overstating capacity | Medium / Medium (credibility) | Claim policy (PRD §12.3) repeated in this document; load-test records required |

---

## 17. Architecture issues and open trade-offs (for PO review)

### 17.1 Issues requiring a PO decision

| ID | Issue | Why it matters | Proposed resolution |
|---|---|---|---|
| **AI-01** | **Ownership transfer process** (S-03-5). With self-role assignment prohibited (AZ-10), a **sole** Tenant Owner cannot step down or hand over: removing their own Owner role is itself a self-assignment. There is no FR for a transfer yet | Without a process, a tenant can get stuck with an unavailable sole Owner. The PO requires a separate, controlled, audited process | Add a small IAM requirement (proposed **MUST**). (1) An Owner initiates a transfer to an existing ACTIVE member, with MFA step-up. (2) The recipient accepts with MFA step-up within a time limit. (3) The recipient becomes Owner; the initiator's Owner role is removed **by the transfer process**, not by self-assignment. (4) All Owners are notified, and both steps are audited. (5) An unavailable sole Owner is recovered through a Path P-style platform procedure with dual control and identity verification. The architecture supports this with existing patterns (dual control, step-up, audit); **specification in 03/05 after PO approval** |
| **AI-02** | No exception code for **reusing an idempotency key with a different payload** | SD-06 defines replay but not misuse | Add `IDEMPOTENCY_KEY_REUSED` to the 03 §2 catalog when the API is specified (10). Until then, treat it as `VALIDATION_FAILED` |
| **AI-03** | **All-or-nothing CSV import** (FR-MDM-08) vs. transaction length for large files | Very large single transactions hold locks and memory | Keep all-or-nothing semantics: validate into a staging area outside the business transaction, then apply in **one short transaction**. The row limit is set in 11 so the apply transaction stays short |
| **AI-04** | **Statements and aging freshness**. The architecture computes customer and supplier statements **live** from open items (exact), while dashboard aging KPIs come from job-maintained reporting tables with an "as of" time | Confirms that no financial statement is stale | Approve as stated: statements live, dashboards "as of" |
| **AI-05** | **Breached-password screening source** (external k-anonymity range query vs. offline corpus) | External call (privacy, availability) vs. local data maintenance | Decide in 11. The architecture supports both; the call happens outside any transaction |

**PO decisions (2026-12-17).** All five issues are decided:
- **AI-01 Approved.** Two-stage ownership transfer, with MFA for both the current Owner and the recipient. The transfer service removes the previous Owner role. All Owners are notified and every stage is audited. Recovery of an unavailable sole Owner uses a platform procedure with **two distinct authorized operators** and documented identity verification. Delivered in P0.5.
- **AI-02 Approved.** `IDEMPOTENCY_KEY_REUSED` is raised when a key is presented with a different payload. Identical retries return the original result.
- **AI-03 Approved.** CSV imports go through staging, then validation, then one controlled atomic apply. Row and file-size limits are set in 11.
- **AI-04 Approved.** Statements are exact live calculations. Dashboard aging metrics are timestamped and show their "as of" time.
- **AI-05 Approved.** Passwords are screened against an **offline** compromised-password list for MVP. Raw passwords are never sent to an external provider. List maintenance is documented in 11.

### 17.2 Open technical trade-offs (to be closed in 09–12; none changes scope)

| Trade-off | Current recommendation | Close in |
|---|---|---|
| Fastify vs. Express 5 | Fastify; Express 5 acceptable | 12 |
| Graphile Worker vs. pg-boss | Graphile Worker; re-check pg-boss transactional enqueue maturity | 12 |
| Kysely vs. Drizzle | Kysely | 09 / 12 |
| Partition granularity (monthly vs. quarterly) and index set | Monthly (working assumption) | 09 |
| Read-replica trigger point | Only if load tests show reporting contention | 11 / 12 |
| Chart library | Pick under UX-CHT-01…06 | 12 |
| Local S3-compatible emulator | A maintained option (not MinIO CE) | 12 |
| Hosting vendors and cost | Managed PostgreSQL + container host + managed object storage | 12 |
| Exact timeouts, token lifetimes, rate limits, lock timeouts, import limits | — | 11 |

---

## 18. Architecture decision records

| ADR | Title | Status |
|---|---|---|
| [ADR-001](architecture-decisions/ADR-001-architecture-style.md) | Architecture style: modular monolith with API and worker processes | Proposed |
| [ADR-002](architecture-decisions/ADR-002-multi-tenant-isolation.md) | Multi-tenant isolation: shared schema with tenant_id and PostgreSQL RLS | Proposed |
| [ADR-003](architecture-decisions/ADR-003-data-access-and-authorization.md) | Data access and authorization model | Proposed |
| [ADR-004](architecture-decisions/ADR-004-inventory-ledger-and-valuation.md) | Inventory ledger and valuation consistency | Proposed |
| [ADR-005](architecture-decisions/ADR-005-background-processing.md) | Background processing: PostgreSQL job queue as transactional outbox | Proposed |
| [ADR-006](architecture-decisions/ADR-006-authentication-and-sessions.md) | Authentication and session architecture | Proposed |
| [ADR-007](architecture-decisions/ADR-007-reporting-strategy.md) | Reporting strategy | Proposed |
| [ADR-008](architecture-decisions/ADR-008-file-storage.md) | File storage approach | Proposed |
| [ADR-009](architecture-decisions/ADR-009-backend-framework-and-data-access.md) | Backend framework and data-access layer | Proposed |
| [ADR-010](architecture-decisions/ADR-010-frontend-stack-and-monochrome-enforcement.md) | Frontend stack and monochrome enforcement | Proposed |
| [ADR-011](architecture-decisions/ADR-011-decimal-arithmetic-and-time.md) | Decimal arithmetic and time handling | Proposed |
| [ADR-012](architecture-decisions/ADR-012-deployment-topology.md) | Deployment topology and environments | Proposed |

All ADRs are **Proposed** until the Product Owner approves this deliverable.

---

## 19. Handover to later deliverables (not started)

| Deliverable | Receives from this architecture |
|---|---|
| 09 Database design | Module schemas; tenant-leading composite keys; RLS policy pattern; DB roles and grants; ledger, cost-record and audit partitioning; balance check constraints; idempotency store; numbering counters; job-queue placement |
| 10 API specification | Resource and command structure per module; idempotency header; error codes (03 §2, plus AI-02); session and CSRF conventions; pagination conventions (NFR-PERF-01); `/api/v1` versioning (NFR-MNT-05) |
| 11 Security and NFR specification | Timeouts and lifetimes; rate-limit thresholds; lock timeout and retry counts; import and export limits; statement timeouts; argon2id parameters; breached-password source (AI-05); latency targets |
| 12 Roadmap | The **detailed implementation phase map** under the [Delivery Phase Strategy](delivery-phase-strategy.md) (P0.1…P4.5); version pinning; vendor selection; open trade-offs (§17.2); environment build-out order; load-test plan supporting the claim policy |

---

## 20. Change log

| Version | Date | Summary |
|---|---|---|
| 1.0 | 2026-12-16 | First proposed system architecture: style evaluation, 15 modules with dependency rules, tenant isolation with RLS defense in depth, inventory posting and valuation concurrency design, transaction and job boundaries, reporting, security, technology evaluation, deployment, quality attributes, risks, traceability and 12 ADRs. Before writing, PO decisions of 2026-12-16 were recorded in 02 (v1.1), 03–07 and the traceability matrix (v1.1). |
| 1.0 (rev.) | 2026-12-16 | Linked to the Delivery Phase Strategy (A0 of planning phases; 12 holds the detailed phase map). Baseline reference updated to PRD v1.2. No architectural change. |
| 1.0 (rev. 2) | 2026-12-17 | PO decisions on AI-01…AI-05 recorded in §17.1 (all approved as stated above). |
