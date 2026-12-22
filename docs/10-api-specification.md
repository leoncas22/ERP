# STOCKWISE — API Specification (Deliverable 10)

| Field | Value |
|---|---|
| Document | API specification: conventions, and the endpoint contracts of each implementation sub-step |
| Version | 0.1 (conventions as built in P0.3–P0.4; **P0.5a slice approved** on 2026-12-22 with API-01…API-05, [strategy §8.6](delivery-phase-strategy.md)) |
| Date | 2026-12-22 |
| Staging | Written **in slices** (DC-14; PO decision Q-02 of 2026-12-22, [strategy §8.5](delivery-phase-strategy.md)). Each sub-step's slice is approved at the start of that sub-step and before its code. The full endpoint catalog for P0.5 is in [P0.5 plan §3.2](phase-reports/P0.5-plan.md) |
| Baseline | [03 FRS](03-functional-requirements.md) §2 (exception catalog) · [05 role and permission matrix](05-role-permission-matrix.md) · [08](08-system-architecture.md) §6, §12.4 · [ADR-003](architecture-decisions/ADR-003-data-access-and-authorization.md) · [ADR-006](architecture-decisions/ADR-006-authentication-and-sessions.md) · [09](09-database-design.md) |
| Implementation | `apps/api/src/app.ts`, `apps/api/src/kernel/errors.ts`, `apps/api/src/iam/routes.ts`, `apps/api/src/routes/` |

---

## 1. Conventions (as built, binding for every slice)

| Topic | Rule |
|---|---|
| Base path | `/api/v1`. A breaking change needs a new version path (SR-06) |
| Format | JSON request and response bodies, UTF-8. Ids are UUID strings. Timestamps are ISO 8601 in UTC; business dates are `YYYY-MM-DD` in the company timezone (ADR-011) |
| Authentication | Session cookies only (`__Host-sw_session`, `__Secure-sw_refresh`; ADR-006). No bearer tokens. Without a valid session: `401 UNAUTHENTICATED` |
| Session state | Only `AUTHENTICATED` sessions reach tenant data. Otherwise `403 MFA_ENROLLMENT_REQUIRED` (or the state-specific code from P0.4) |
| Tenant | Always the session's verified tenant (09 §4.2 `verified-membership`). **No endpoint accepts a tenant id as authority**; without a selected tenant: `409 TENANT_SELECTION_REQUIRED` |
| CSRF | Every unsafe method (POST, PUT, PATCH, DELETE) needs an allowed `Origin` (`Referer` only when `Origin` is absent), `Sec-Fetch-Site: same-origin` when sent, and `X-Stockwise-Request: 1`. Otherwise `403 CSRF_REJECTED`. No CORS |
| Language | Messages follow `Accept-Language` (`en` or `id`, default `en`). Error codes never change with language |
| Correlation | The server generates a correlation id per request; it is returned in `X-Correlation-Id` and in every error body. Client-supplied ids are not trusted |
| Errors | One envelope: `{ "error": { "code", "message", "correlationId", "fields"? } }`. `fields` is a list of `{ "field", "code", "message" }` for validation failures; rejected values are never echoed. Status per code from `kernel/errors.ts` (03 §2). 5xx bodies never contain internals |
| Rate limits | `429 RATE_LIMITED` or `423 MFA_FACTOR_LOCKED`, with `Retry-After` in seconds |
| Caching | Authentication and health responses are `Cache-Control: no-store`. Tenant data responses are `no-store` as well (from P0.5a) |

### 1.1 Authorization conventions (from P0.5a)

- Every check runs on the server, on every request, in the order of 05 §1.4.
- A target **outside the caller's scope** answers `404 NOT_FOUND`, exactly as a missing record does (AZ-05, BR-TEN-06).
- A target the caller **can see** but has no permission to act on answers `403 FORBIDDEN`.
- Permission codes are those of 05 §3. Each endpoint below names the permission it requires. "Membership" means an ACTIVE membership in the session's tenant and no permission code.
- Responses that describe the caller's permissions are **hints for the UI only**; the server never trusts them back.

### 1.2 Conventions for later slices (approved, API-03; from P0.5b)

| Topic | Proposal |
|---|---|
| Lists | `?limit=` (default 50, maximum 200) and `?cursor=` (opaque). Response `{ "items": [...], "nextCursor": string \| null }`. Default order is stated per endpoint |
| Create commands | Header `Idempotency-Key` (1–200 printable characters). Same key with the same body replays the first response; with a different body: `409 IDEMPOTENCY_KEY_REUSED` (AI-02; the store exists, 09 §5.2; the code is added to `kernel/errors.ts` with its first use) |
| Updates | `PATCH` with only the changed fields plus `version` for optimistic concurrency: `409 STALE_VERSION` on mismatch |
| Commands that are not CRUD | `POST /…/{id}/<verb>` (for example `/deactivate`) |

## 2. Endpoints as built before P0.5

Documented in the phase reports, which remain the reference for their contracts:

| Phase | Endpoints | Reference |
|---|---|---|
| P0.1, P0.3 | `GET /api/v1/health`, `GET /api/v1/ready` | [P0.3 report](phase-reports/P0.3-report.md) |
| P0.4 | `/api/v1/auth/*` (sign-in, sign-out, refresh, session, MFA, password, tenant selection, preferences); `GET /api/v1/tenant` | [P0.4 report §4](phase-reports/P0.4-report.md) |

P0.5a changes none of them. The session response is unchanged: it never exposed the `privileged` flag.

## 3. P0.5a slice

Scope: [P0.5 plan §5 P0.5a](phase-reports/P0.5-plan.md); schema [09 §5.10–5.11](09-database-design.md). P0.5a adds **read-only** endpoints. It adds no command, so it needs no CSRF exemption and no idempotency key.

### 3.1 `GET /api/v1/me/permissions`

The caller's role assignments and effective permissions in the current tenant, for the SPA to show or hide navigation. **UI hint only** (§1.1).

| Item | Value |
|---|---|
| Permission | Membership |
| Request | No parameters |
| Errors | `401 UNAUTHENTICATED`, `403 MFA_ENROLLMENT_REQUIRED`, `409 TENANT_SELECTION_REQUIRED` |
| Audit | None (read) |

Response `200`:

```json
{
  "tenantId": "uuid",
  "assignments": [
    {
      "id": "uuid",
      "role": "WH",
      "scope": {
        "level": "W",
        "companyId": "uuid",
        "branchId": "uuid",
        "warehouseId": "uuid"
      }
    }
  ],
  "permissions": [
    {
      "code": "inventory.view",
      "tenantWide": false,
      "companyIds": [],
      "branchIds": [],
      "warehouseIds": ["uuid"]
    }
  ]
}
```

- `scope` lists only the ids its level uses (`T` none; `C` company; `B` company and branch; `W` all three).
- `permissions` is the union over assignments (AZ-03), one entry per permission code held, sorted by code (code-point order, the same on every server locale). `assignments` are ordered by role (05 §2 order), then broadest scope first. `tenantWide: true` means a `T` assignment grants it, and the id lists are then empty.
- Grants that 05 marks **A** (usable only where the approval matrix assigns the role) are listed with `"approvalMatrixOnly": true`. Grants marked **○** (support session only) are never listed for tenant members.
- A membership without roles gets `assignments: []` and `permissions: []`.

### 3.2 `GET /api/v1/roles`

The predefined role catalog (FR-IAM-04). Read-only: there is no endpoint to create or change a role, and none will be added (D-07, AZ-06).

| Item | Value |
|---|---|
| Permission | `tenant.user.role_assign` (05 §4.2; FR-IAM-04 read) |
| Errors | as §3.1, plus `403 FORBIDDEN` without the permission |
| Audit | None (read) |

Response `200`:

```json
{
  "items": [
    {
      "code": "CM",
      "name": "Company Manager",
      "assignableScopes": ["C", "B"],
      "permissions": [{ "code": "audit.view", "approvalMatrixOnly": false }]
    }
  ]
}
```

- Order: TO, TA, CM, PUR, WH, SAL, FIN, AUD, AUDX (05 §2).
- `name` follows `Accept-Language`. The Indonesian names are proposed in §3.5 (API-05).
- The platform roles PSA and SYS are not listed, because they cannot be assigned in a tenant.

### 3.3 Organization unit reads (API-01)

These reads make the P0 forms of BT-02, BT-03 and BT-04 testable over HTTP (Q-07). P0.5b adds the write commands to the same resources.

**Visibility rule (API-01).** A unit is visible when an assignment of the caller covers it, at any level (05 §1.2). Its **ancestors** are visible as references only (`id`, `code`, `name`), so that a warehouse-scoped user can see which branch and company their warehouse belongs to. Business units are visible to callers whose scope covers their company. No 05 permission is required: 05 has no organization-read permission, and every member needs to see the units they work in.

| Endpoint | Returns | Out of scope or unknown id |
|---|---|---|
| `GET /api/v1/org/units` | The visible tree: companies → branches → warehouses, and business units under their company | — |
| `GET /api/v1/org/companies/{id}` | One company | `404 NOT_FOUND` |
| `GET /api/v1/org/branches/{id}` | One branch | `404 NOT_FOUND` |
| `GET /api/v1/org/warehouses/{id}` | One warehouse | `404 NOT_FOUND` |

Response of `GET /api/v1/org/units`, `200`:

```json
{
  "companies": [
    {
      "id": "uuid",
      "code": "PTA",
      "name": "PT Contoh Abadi",
      "status": "ACTIVE",
      "access": "scoped",
      "businessUnits": [{ "id": "uuid", "code": "RTL", "name": "Retail", "status": "ACTIVE" }],
      "branches": [
        {
          "id": "uuid",
          "code": "HO",
          "name": "Head Office",
          "status": "ACTIVE",
          "isHeadOffice": true,
          "access": "reference",
          "warehouses": [
            {
              "id": "uuid",
              "code": "WH-JKT",
              "name": "Gudang Jakarta",
              "status": "ACTIVE",
              "sellable": true,
              "access": "scoped"
            }
          ]
        }
      ]
    }
  ]
}
```

- `access` is `scoped` when an assignment covers the unit, and `reference` when it is shown only as an ancestor. A `reference` unit carries no `address`, and its single-unit read answers `404 NOT_FOUND`.
- Order: by `code` at each level (code-point order). The tree is not paginated in P0.5a. Pagination arrives with the P0.5b management lists, if they need it.

Single-unit responses: the unit's own fields (`id`, `code`, `name`, `status`, `address`, `createdAt`, `updatedAt`, and `companyId`, `branchId`, `isHeadOffice`, `sellable` where they apply).

**Denied id-addressed reads (API-02).** A `404` on a single-unit read is recorded in `audit.security_events` as `authz.target_not_found`. The record holds the actor, the session's tenant, the target type (`tenancy.company`, `tenancy.branch` or `tenancy.warehouse`) and the requested id, and nothing else. A malformed id answers `400 REQUEST_ERROR` and is not recorded. This is how BT-01's "audit records the attempt" is met for P0 resources. Cross-tenant and non-existent ids are indistinguishable by design (RLS), so both are recorded.

### 3.4 Error codes in this slice

No new code. Used: `UNAUTHENTICATED` 401, `MFA_ENROLLMENT_REQUIRED` 403, `TENANT_SELECTION_REQUIRED` 409, `FORBIDDEN` 403, `NOT_FOUND` 404, `REQUEST_ERROR` 400 (a malformed id in the path), all already in `kernel/errors.ts` with EN and ID messages.

### 3.5 Permission catalog in code (API-04) and role names (API-05)

- **API-04.** The role → permission map is encoded for the **whole** 05 §3 catalog, all modules, with the markers ● (granted), A (approval-matrix-gated; enforced from P1.6) and ○ (support session only; enforced from P0.5g). A table-driven test compares every cell of 05 §4 with the code. Permissions of later modules exist in the map but no endpoint uses them until their phase.
- **API-05.** Role names in both languages (approved): the EN locale shows the English names of 05 §2, the ID locale the Indonesian names, both from the locale files.

| Code | English (EN locale) | Indonesian (ID locale) |
|---|---|---|
| TO | Tenant Owner | Pemilik Organisasi |
| TA | Tenant Administrator | Administrator Organisasi |
| CM | Company Manager | Manajer Perusahaan |
| PUR | Purchasing Staff | Staf Pembelian |
| WH | Warehouse Staff | Staf Gudang |
| SAL | Sales Staff | Staf Penjualan |
| FIN | Finance Staff | Staf Keuangan |
| AUD | Auditor / Read-only | Auditor (hanya baca) |
| AUDX | Auditor with Export | Auditor dengan Ekspor |

"Organisasi" follows the term the P0.4 Indonesian UI already uses for a tenant.

### 3.6 Effect on existing endpoints

- `GET /api/v1/tenant`: unchanged; membership only.
- MFA enforcement (`MFA_ENROLLMENT_REQUIRED`) now follows TO and TA assignments instead of the `privileged` flag (09 §5.11). The observable behavior for existing users is unchanged after the backfill.

### 3.7 Planned tests (P0.5a)

- Contract tests for each endpoint: shapes, ordering, and the language of `name`.
- Authorization:
  - `401`, `403`, `409` preconditions;
  - `FORBIDDEN` for `/roles` without `tenant.user.role_assign`;
  - BT-02: a company-scoped user requesting a unit of another company gets `NOT_FOUND`;
  - BT-03: a branch-scoped user sees only their branch's warehouses, and a direct id of another branch gets `NOT_FOUND`;
  - BT-04 (P0 form): a warehouse-scoped user requesting another warehouse gets `NOT_FOUND`;
  - BT-01: a unit of tenant B requested from tenant A gets `NOT_FOUND`, recorded as a security event;
  - BT-07: tenant or company ids sent by the client change nothing.
- The 05 matrix test (API-04).
- A route-table test listing the exact routes, as in P0.4.

## 4. Decisions

All approved by the PO on 2026-12-22 (API-05 with the EN names for the EN locale).

| ID | Item |
|---|---|
| API-01 | Organization-unit read endpoints move into P0.5a (the plan had them in P0.5b), with the visibility rule in §3.3: membership-based, ancestors as references, and no 05 permission, because 05 has no organization-read permission |
| API-02 | Record `404` results of id-addressed reads as the security event `authz.target_not_found` (BT-01 "audit records attempt") |
| API-03 | Conventions for lists, idempotency keys, updates and commands (§1.2), applied from P0.5b |
| API-04 | Encode the whole 05 catalog now, with markers A and ○, and test every cell |
| API-05 | Indonesian role names (§3.5) |

## 5. Change log

| Version | Date | Summary |
|---|---|---|
| 0.1.1 | 2026-12-22 | P0.5a implemented: ordering of `assignments`, permission codes and units made explicit; denied-read target types and the malformed-id case stated |
| 0.1 | 2026-12-22 | First version (PO decision Q-02): conventions as built in P0.3–P0.4, authorization conventions, proposed conventions for later slices, the as-built endpoint index, and the P0.5a slice (`/me/permissions`, `/roles`, organization-unit reads). Decisions API-01…API-05, approved by the PO the same day |
