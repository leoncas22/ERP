# STOCKWISE — API Specification (Deliverable 10)

| Field | Value |
|---|---|
| Document | API specification: conventions, and the endpoint contracts of each implementation sub-step |
| Version | 0.5 (conventions as built in P0.3–P0.4; P0.5a slice **approved** on 2026-12-22 with API-01…API-05, [strategy §8.6](delivery-phase-strategy.md); P0.5b slice **approved** on 2026-12-24 with API-06…API-12, [strategy §8.10](delivery-phase-strategy.md); P0.5c slice **approved** on 2026-12-24 with API-13…API-19, [strategy §8.12](delivery-phase-strategy.md); P0.5d slice **approved** on 2026-12-24 with API-20…API-26, [strategy §8.14](delivery-phase-strategy.md); P0.5e slice awaits approval with API-27…API-34, [strategy §8.15](delivery-phase-strategy.md)) |
| Date | 2026-12-24 |
| Staging | Written **in slices** (DC-14; PO decision Q-02 of 2026-12-22, [strategy §8.5](delivery-phase-strategy.md)). Each sub-step's slice is approved at the start of that sub-step and before its code. The full endpoint catalog for P0.5 is in [P0.5 plan §3.2](phase-reports/P0.5-plan.md) |
| Baseline | [03 FRS](03-functional-requirements.md) §2 (exception catalog) · [05 role and permission matrix](05-role-permission-matrix.md) · [08](08-system-architecture.md) §6, §12.4 · [ADR-003](architecture-decisions/ADR-003-data-access-and-authorization.md) · [ADR-006](architecture-decisions/ADR-006-authentication-and-sessions.md) · [09](09-database-design.md) |
| Implementation | `apps/api/src/app.ts`, `apps/api/src/kernel/errors.ts`, `apps/api/src/iam/routes.ts`, `apps/api/src/routes/`, `apps/api/src/tenancy/`, `apps/api/src/platform/` |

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

### 1.2 Conventions for lists and commands (approved, API-03; applied from P0.5b, §4)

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

## 4. P0.5b slice

Scope: [P0.5 plan §5 P0.5b](phase-reports/P0.5-plan.md) (b-1…b-9); schema [09 §5.12](09-database-design.md). Written with the code in one round (strategy §8.7); decisions API-06…API-12 in §6. Implementation: `apps/api/src/tenancy/org-routes.ts` (reads), `org-admin-routes.ts` (commands), `route-support.ts`, `management.ts`.

### 4.1 Endpoints

`{r}` is one of `companies`, `branches`, `business-units`, `warehouses`, `tax-locations`. `ORG` = `tenant.org.manage` (05: TO, TA; tenant scope).

| Method and path | Permission | Success |
|---|---|---|
| `GET /api/v1/org/{r}` | Membership; items filtered by scope (API-01 rule) | `200` list |
| `GET /api/v1/org/{r}/{id}` | Membership; out of scope → `404` | `200` |
| `POST /api/v1/org/{r}` + `Idempotency-Key` | `ORG` on the parent (tenant for a company) | `201` the created unit |
| `PATCH /api/v1/org/{r}/{id}` | `ORG` on the unit | `200` the unit |
| `POST /api/v1/org/{r}/{id}/deactivate`, `…/reactivate`, body `{ "version" }` | `ORG` on the unit | `200` the unit |
| `GET /api/v1/org/companies/{id}/settings` | Membership covering the company (API-09) | `200` |
| `PATCH /api/v1/org/companies/{id}/settings` | `ORG`; changing `buMandatory` also needs `tenant.settings.manage` | `200` settings |
| `GET /api/v1/org/companies/{id}/numbering` | Membership covering the company | `200` |
| `PATCH /api/v1/org/companies/{id}/numbering` | `tenant.numbering.manage` on the company | `200` numbering |

The P0.5a reads (`/org/units`, single company, branch and warehouse) are unchanged except that single reads now include `version`, and branches `timezoneOverride`, `effectiveTimezone` and `taxLocationId`.

### 4.2 Lists (API-03)

Query: `limit` (1–200, default 50), `cursor`, `status` (`ACTIVE` or `INACTIVE`), `companyId`, `branchId` (warehouses). Unknown parameters: `422`. Order: `code`, then `id` (code-point order), across companies. Response `{ "items": [...], "nextCursor": string | null }`. The cursor is opaque (base64url of the last code and id); a malformed or forged cursor answers `400 REQUEST_ERROR` (`cursor` `invalid_format`). Filtering by a company of another tenant returns an empty list, never an error.

### 4.3 Request bodies

All bodies are strict: an unknown field (for example `tenantId`, or `branchId` on a warehouse update) answers `422` with `unrecognized_keys`.

| Resource | Create | Update (`version` required, every other field optional) |
|---|---|---|
| Company | `code`, `name`, `address?` | `code`, `name`, `address` |
| Branch | `companyId`, `code`, `name`, `address?`, `timezoneOverride?`, `taxLocationId?` | the same without `companyId` |
| Business unit | `companyId`, `code`, `name`, `address?` | `code`, `name`, `address` |
| Warehouse | `branchId`, `code`, `name`, `address?`, `sellable?` (default true) | `code`, `name`, `address`, `sellable`. The branch never changes (BR-TEN-08, b-2) |
| Tax location | `companyId`, `code`, `name`, `nitku`, `address?`, `isHeadOffice?` | `code`, `name`, `nitku`, `address` |
| Settings | — | `legalName`, `npwp`, `legacyNpwp`, `pkp`, `pkpEffectiveDate` (`YYYY-MM-DD`), `nib`, `baseCurrency`, `locale` (`id-ID`, `en-US`), `timezone`, `fiscalYearStartMonth` (1–12), `buMandatory` |
| Numbering | — | `branchSegment`, `prefixes` (object: document type → prefix; only the changed types) |

Codes `^[A-Z0-9-]{2,20}$`; names 1–120 after trimming; addresses ≤ 500 or null. Identifiers may be typed with spaces, dots, dashes or slashes; they are stored digits only. A value equal to the stored one changes nothing and does not bump `version`.

### 4.4 Read shapes

- Unit: `id`, `code`, `name`, `status`, `address`, `version`, `createdAt`, `updatedAt`, and per kind `companyId`, `branchId`, `isHeadOffice`, `sellable`, `timezoneOverride`, `effectiveTimezone` (the override, else the company zone; display only), `taxLocationId`, `nitku`.
- Settings: the fields of §4.3 plus `companyId`, `baseCurrencyLocked`, `today` (the date in the company zone, FR-L10N-04), `taxSetup.headOfficeLocationMissing` (09 DB-26), `version`, `updatedAt`.
- Numbering: `companyId`, `branchSegment`, `prefixes` (all 22 SD-04 types), `version`, `updatedAt`.

### 4.5 Rules and their errors

| Rule | Answer |
|---|---|
| Missing or malformed `Idempotency-Key` on a create | `400 REQUEST_ERROR` (`Idempotency-Key` `required` / `invalid_format`) |
| Same key, different body (per identity) | `409 IDEMPOTENCY_KEY_REUSED` (new code, EN and ID) |
| Same key and body | The first response replayed, same status (API-07). A create that failed leaves the key unused |
| `version` differs from the stored one | `409 STALE_VERSION` |
| Code already used in the parent; NITKU already used in the tenant; second head-office location; duplicate prefix | `422 VALIDATION_FAILED` with the field and `duplicate` |
| Wrong identifier length or non-digits | `422 IDENTIFIER_FORMAT_INVALID` (b-3: 15 digits in `npwp`) |
| NITKU not starting with the company NPWP; NPWP change or removal that would orphan a location | `422 NPWP_NITKU_MISMATCH`, field `nitku` or `npwp` with `npwp_mismatch` |
| Tax location before the company has an NPWP | `422 VALIDATION_FAILED` (`nitku` `npwp_required`) |
| `pkp` true without `pkpEffectiveDate` | `422 VALIDATION_FAILED` (`pkpEffectiveDate` `required`); `pkp` false clears the date |
| Unknown currency | `422 VALIDATION_FAILED` (`baseCurrency` `invalid_value`) |
| Currency change after the first posting | `409 BASE_CURRENCY_LOCKED` (b-6) |
| Branch links a location of another company | `422 CROSS_COMPANY_REFERENCE` |
| Create, link or reactivate under an inactive parent or location | `422 INACTIVE_MASTER_RECORD` |
| Deactivate the last active branch; a branch with active warehouses; a company with active children; a location in use or the head-office location while an NPWP is set | `409 DEACTIVATION_BLOCKED`, field `branches`, `warehouses`, `businessUnits` or `taxLocations` with `last_active_branch`, `active_children`, `in_use` or `head_office_tax_location` |
| Deactivate an inactive unit, reactivate an active one | `409 INVALID_STATUS_TRANSITION` |
| Concurrent structural changes in one company | Serialized by the company lock (09 §5.12); the later request sees the earlier one's result, for example `409 DEACTIVATION_BLOCKED` |
| Suspended tenant | `403 TENANT_SUSPENDED` (API-10) |

### 4.6 Authorization order and denied commands

1. Session (`401` before the body is read: an anonymous caller learns nothing from validation).
2. CSRF (§1).
3. Body and path validation (`400`, `422`): they depend on the request only, never on stored data.
4. Tenant transaction; suspended tenant (`403`).
5. Idempotency claim (creates).
6. Target or parent loaded; **not covered by the caller's scope → `404 NOT_FOUND`**, recorded as `authz.target_not_found` exactly as a denied read (API-02, API-11).
7. Covered but permission missing → `403 FORBIDDEN`.
8. Business rules (§4.5), write, audit, commit.

### 4.7 Audit actions (b-7)

Every successful command writes one audit record in the same transaction, actor = the identity, `company_id` = the unit's company, only changed fields `{ before, after }` (09 §10):

`tenancy.<entity>.created`, `.updated`, `.deactivated`, `.reactivated` for `company`, `branch`, `business_unit`, `warehouse`, `tax_business_location`; `tenancy.company.settings_updated`; `tenancy.numbering_settings.created` (with a new company) and `.updated` (fields `branch_segment` and `prefix_<type>`). A branch or head-office tax location deactivated or reactivated with its company carries `metadata.reason` `company_deactivated` / `company_reactivated` (09 DB-25).

### 4.8 Tests (P0.5b, done)

`test/org-management.integration.test.ts` (25 tests, real PostgreSQL through HTTP, including two concurrency tests), `test/org-settings.test.ts` (13 unit tests), `test/routes.test.ts` (route set; `401` before validation on every organization route; CSRF), conformance in `tenant-isolation.integration.test.ts`, migration tests for 0007. The permission matrix test runs every write action for TO, TA, CM, PUR, SAL, FIN, WH, AUD, AUDX and a member without a role, and derives the expected `2xx`, `403` or `404` from the policy engine fed the same assignments.

## 5. P0.5c slice

Scope: [P0.5 plan §5 P0.5c](phase-reports/P0.5-plan.md) (c-1…c-11); schema [09 §5.13](09-database-design.md). Conventions as in §1.2 and §4.6. Implementation: `apps/api/src/iam/user-routes.ts`, `members.ts`, `invitations.ts`, `tenant-security.ts`, `routes.ts`, `service.ts`.

### 5.1 Endpoints

Permissions are at tenant scope (05: TO, TA). "Owner rule": roles or users with TO also need `tenant.owner.manage` (TO only).

| Method and path | Permission | Success |
|---|---|---|
| `GET /api/v1/users?status=&limit=&cursor=` | `tenant.user.role_assign` | `200` list, ordered by email |
| `PUT /api/v1/users/{id}/roles`, body `{ version, roles }` | `tenant.user.role_assign`; owner rule | `200` user |
| `POST /api/v1/users/{id}/disable`, body `{ version, reason }` | `tenant.user.disable`; users with TO or TA need `tenant.owner.manage` | `200` user |
| `POST /api/v1/users/{id}/enable`, body `{ version }` | as disable | `200` user |
| `GET /api/v1/invitations?status=&limit=&cursor=` | `tenant.user.invite` | `200` list, ordered by email |
| `POST /api/v1/invitations` + `Idempotency-Key`, body `{ email, roles, message? }` | `tenant.user.invite` and `tenant.user.role_assign`; owner rule | `201` invitation |
| `POST /api/v1/invitations/{id}/resend`, `…/revoke`, body `{ version }` | as create, on the invitation's roles | `200` invitation |
| `GET`, `PATCH /api/v1/tenant/security`, body `{ version, mfaRequiredForAll }` | `tenant.mfa.policy.manage` | `200` settings |
| `POST /api/v1/auth/invitations/preview`, body `{ token }` | None: the token is the authorization | `200` `{ tenantName, email, expiresAt, accountExists, displayName }` (`displayName` since P0.5e: a suggestion or null) |
| `POST /api/v1/auth/invitations/accept`, body `{ token, account? }` | The token; for an existing account also a session of that account | `200` `{ state }`, session cookies |

A role is `{ "role": "WH", "scope": { "level": "W", "warehouseId": "…" } }`. `level` is `T`, `C`, `B` or `W` with exactly the matching id (`companyId`, `branchId`, `warehouseId`). There is no business-unit scope (US-IAM-02 AC2). `PUT …/roles` replaces the whole list; an identical list changes nothing. `account` is `{ displayName, password, language }`.

- User: `id` (membership), `email`, `displayName`, `status`, `isSelf`, `roles`, `version`, `createdAt`.
- Invitation: `id`, `email`, `message`, `status` (`INVITED`, `EXPIRED`, `ACCEPTED`, `REVOKED`), `roles`, `invitedBy`, `expiresAt`, `lastSentAt` (null until the email is sent), `version`, `createdAt`. Never the token.

### 5.2 Rules and their errors

| Rule | Answer |
|---|---|
| Changing your own roles, Owners included (AZ-10) | `403 SELF_ROLE_ASSIGNMENT_PROHIBITED` |
| Removing or disabling the last ACTIVE Owner | `409 LAST_OWNER` |
| Administrator acting on an Owner role; disabling or enabling an Administrator | `403 FORBIDDEN` |
| Administrator removing the Owner or Administrator role from someone (05 footnote ³, v1.2) | `403 FORBIDDEN`, recorded as `authz.permission_denied` |
| Role not allowed at that scope level | `422 VALIDATION_FAILED` (`roles.N.scope.level`) |
| Unit unknown in this tenant | `404 NOT_FOUND` |
| Address already a user (also a disabled one: enable them) or already invited | `422 VALIDATION_FAILED` (`email` `already_member` / `already_invited`) |
| Roles of a disabled user; disabling twice; resending or revoking a closed invitation | `409 INVALID_STATUS_TRANSITION` |
| Other `version` | `409 STALE_VERSION` |
| Token unknown, malformed, used, revoked, replaced or expired | `410 LINK_INVALID`, the same answer for all: "This link is no longer valid." |
| Accept for an existing account without a session / with another account's session | `401 UNAUTHENTICATED` / `403 FORBIDDEN` |
| Suspended tenant, also on accept | `403 TENANT_SUSPENDED` |
| 50 invitations per inviter and hour, 200 per tenant and day (resends count); 20 accept attempts per client address in 15 minutes (failed previews count) | `429 RATE_LIMITED` with `Retry-After` |

Effects: a role change applies on the user's next request (nothing is cached). Disabling ends the user's sessions in this tenant only. A user who gets TO or TA without MFA, by role change, enable or invitation, gets `403 MFA_ENROLLMENT_REQUIRED` until they enroll. Every ACTIVE Owner is told by email when a TO or TA role is added or removed (FR-IAM-03).

### 5.3 Audit actions

`iam.invitation.created`, `.email_sent`, `.resent`, `.revoked`, `.accepted`; `iam.membership.created`, `.disabled` (with `reason` and the number of sessions ended), `.enabled`; `iam.role_assignment.created`, `.removed`; `tenancy.security_settings.updated`; `iam.notification.email_sent`. Refused and rate-limited accept attempts are security events (`iam.invitation.accept`, `iam.invitation.send`).

### 5.4 Tests

`test/users.integration.test.ts` (29, real PostgreSQL and worker through HTTP), `test/mail.test.ts` and `test/config.test.ts` (texts, SMTP, TLS rules), `test/jobs.integration.test.ts` (effect jobs), route set and `401` in `test/routes.test.ts`. The permission matrix runs all 10 actions for the 9 tenant roles and a member without a role.

## 6. P0.5d slice

Scope: [P0.5 plan §5 P0.5d](phase-reports/P0.5-plan.md) (d-1…d-6); schema [09 §5.14](09-database-design.md). Implementation: `apps/api/src/iam/routes.ts`, `service.ts`, `password-reset.ts`, `identity-mail.ts`.

### 6.1 Endpoints

Both are public. CSRF rules apply as everywhere (§1).

| Method and path | Authorization | Success |
|---|---|---|
| `POST /api/v1/auth/password-reset/request`, body `{ email }` | None | `204`, always the same |
| `POST /api/v1/auth/password-reset/complete`, body `{ token, newPassword }` | The token | `204`; session cookies cleared |

The link is `<APP_BASE_URL>/password-reset#<token>`. The token is in the URL fragment and is sent only in this POST body, as for invitations (API-13).

### 6.2 Rules and their errors

| Rule | Answer |
|---|---|
| Address unknown or account disabled | `204`; nothing is sent |
| More than 3 requests per address in an hour | `204`; nothing is sent; recorded |
| More than 20 requests per client address in an hour | `429 RATE_LIMITED` with `Retry-After` |
| More than 10 completions per client address in 15 minutes, right or wrong | `429 RATE_LIMITED` with `Retry-After` |
| Token unknown, malformed, used, replaced or expired (30 minutes), or account disabled | `410 LINK_INVALID`, the same answer as for an invitation (§5.2) |
| New password against the policy | `422 VALIDATION_FAILED` (`newPassword`); the link stays usable |

Effects of a completed reset: every session of the person ends, on all devices and in all tenants. No session is opened: the person signs in again, with their second factor when they have one. If another account is signed in in that browser, it is signed out too.

### 6.3 Security emails (FR-NOTIF-06)

| Event | To the person | To the Owners |
|---|---|---|
| Password changed; password reset | Yes | If privileged or in several tenants |
| Authenticator replaced | Yes | If privileged or in several tenants |
| Authenticator set up for the first time; new recovery codes | Yes | No |
| Recovery code used | Yes | If privileged or in several tenants |
| Recovery codes locked after too many wrong ones (FR-MFA-09) | Yes | Always |
| Owner or Administrator role added or removed (FR-IAM-03) | Yes | Yes |

"Privileged" means TO or TA in any tenant; "several tenants" means two or more ACTIVE memberships. "The Owners" are the ACTIVE Owners of each of the person's tenants. Each email names only that tenant. The person is not told twice when they are an Owner themselves. Emails go to the account's address in the recipient's language. They contain no link and no secret; only the reset email has a link.

### 6.4 Audit actions

Security events: `iam.password_reset.requested` (masked address; `rate_limited` when refused), `iam.password_reset.not_sent` (no usable account), `iam.identity.password_reset` (with the number of sessions ended; `invalid_link` on failure), `iam.notification.email_sent` (with `kind`). Emails to Owners are recorded in the tenant's audit trail.

### 6.5 Tests

`test/password-reset.integration.test.ts` (real PostgreSQL and worker through HTTP), texts in `test/mail.test.ts`, route set in `test/routes.test.ts`.

## 7. P0.5e slice

Scope: [P0.5 plan §5 P0.5e](phase-reports/P0.5-plan.md) (e-1…e-6); schema [09 §5.15](09-database-design.md). Implementation: `apps/api/src/platform/routes.ts`, `tenants.ts`, `apps/api/src/iam/email-change.ts`.

### 7.1 Endpoints

For platform operators (PSA) with a finished sign-in and a second factor. No tenant role holds any of these permissions. CSRF rules apply as everywhere (§1).

| Method and path | Permission | Success |
|---|---|---|
| `GET /api/v1/platform/tenants?status=&search=&limit=&cursor=` | `platform.tenant.view` | `200` list, ordered by code |
| `POST /api/v1/platform/tenants`, body `{ code, name, defaultLanguage?, ownerEmail, ownerName }` | `platform.tenant.provision` | `201` tenant |
| `POST /api/v1/platform/tenants/{id}/owner-invitation`, body `{ ownerEmail, ownerName }` | `platform.tenant.provision` | `200` tenant |
| `POST /api/v1/platform/tenants/{id}/suspend`, `…/reactivate`, body `{ reason, confirmation }` | `platform.tenant.suspend` | `200` tenant |
| `POST /api/v1/platform/identities/email-change`, body `{ currentEmail, newEmail, confirmation, reason, code }` | `platform.identity.email_change` (new in 05 v1.3) | `204` |
| `GET /api/v1/platform/audit?from=&to=&action=&tenantId=&limit=&cursor=` | `platform.audit.view` | `200` list, newest first |

- Tenant: `id`, `code`, `name`, `status`, `defaultLanguage`, `createdAt`, `ownerInvitation` (`email`, `name`, `status` `INVITED` or `EXPIRED`, `expiresAt`, `lastSentAt`; null unless PROVISIONED). Never the link. No user counts or usage numbers.
- Platform event: `id`, `occurredAt`, `actor` (`type`, `id`, `name`), `action`, `target` (`type`, `id`), `tenant` (`id`, `code`, `name`, or null), `changes`, `metadata`, `correlationId`. IP address and user agent are stored but not returned.
- `GET /api/v1/auth/session` gains `platformRole` (`"PSA"` or null).

### 7.2 Rules and their errors

| Rule | Answer |
|---|---|
| Not an operator | `403 FORBIDDEN`, before the body is read; recorded as `authz.permission_denied` |
| Operator session without a second factor | `401 MFA_REQUIRED` |
| Operator on any tenant route (AZ-09) | `404 NOT_FOUND` |
| Code exists already | `422 VALIDATION_FAILED` (`code` `duplicate`). Nothing is created |
| Owner address belongs to an operator | `422 VALIDATION_FAILED` (`ownerEmail` `operator_address`) |
| Owner invited again after somebody accepted; suspending a tenant that is not ACTIVE; reactivating one that is not SUSPENDED | `409 INVALID_STATUS_TRANSITION` |
| Reason under 5 characters (SD-11) | `422 VALIDATION_FAILED` (`reason`) |
| `confirmation` is not the tenant code, or not the new address | `422 VALIDATION_FAILED` (`confirmation` `mismatch`) |
| Address change: no such account / already used / same address | `422 VALIDATION_FAILED` (`currentEmail` `unknown_account` / `newEmail` `duplicate` / `newEmail` `unchanged`). A question about an unknown account is recorded |
| Address change for an operator account | `403 FORBIDDEN` |
| Wrong authenticator code; five wrong ones | `401 MFA_CODE_INVALID`; then `429 RATE_LIMITED` with `Retry-After`, as at sign-in |
| Audit: more than 366 days / start after end | `422 VALIDATION_FAILED` (`from` `range_too_long` / `too_big`) |
| 50 Owner invitations per operator and hour, 200 per tenant and day | `429 RATE_LIMITED` with `Retry-After` |

Inviting the same address again replaces the link; another address also revokes the first invitation. Without `from` and `to` the audit list covers the last 366 days.

### 7.3 Suspension

Every write of the tenant answers `403 TENANT_SUSPENDED`, including accepting an invitation. Reads, signing in and out, and a person's own account settings keep working. Suspension waits for writes in progress. Background jobs of the tenant wait too, except notifications (05 SY-05). Every ACTIVE Owner is told by email, in their language, without the reason.

### 7.4 Address change

The person is signed out everywhere, and open reset links for the old address die. The old address, the new address and the ACTIVE Owners of all the person's tenants are told. For 30 days the old address also receives every later security notice of §6.3. The password and the second factor stay as they are.

### 7.5 Audit actions

Platform trail: `platform.operator.granted`, `platform.tenant.provisioned`, `.activated`, `.suspended`, `.reactivated`, `platform.owner_invitation.created`, `.resent`, `.revoked`, `platform.identity.email_changed`. Tenant trail: `tenancy.tenant.activated`, `.suspended`, `.reactivated`. Security events: `iam.mfa.step_up`, `platform.identity.email_change` (failed attempts).

### 7.6 Tests

`test/platform.integration.test.ts`, `test/platform-isolation.integration.test.ts` (real PostgreSQL and worker through HTTP), texts in `test/mail.test.ts`, route set in `test/routes.test.ts`.

## 8. Decisions

All approved by the PO on 2026-12-22 (API-05 with the EN names for the EN locale).

| ID | Item |
|---|---|
| API-01 | Organization-unit read endpoints move into P0.5a (the plan had them in P0.5b), with the visibility rule in §3.3: membership-based, ancestors as references, and no 05 permission, because 05 has no organization-read permission |
| API-02 | Record `404` results of id-addressed reads as the security event `authz.target_not_found` (BT-01 "audit records attempt") |
| API-03 | Conventions for lists, idempotency keys, updates and commands (§1.2), applied from P0.5b |
| API-04 | Encode the whole 05 catalog now, with markers A and ○, and test every cell |
| API-05 | Indonesian role names (§3.5) |

P0.5b decisions, approved by the PO on 2026-12-24 ([P0.5b report](phase-reports/P0.5b-report.md)):

| ID | Item |
|---|---|
| API-06 | Command order of §4.6: session first, then body validation, then scope (`404`) and permission (`403`) |
| API-07 | An idempotent replay returns the stored response without re-checking permissions: the key belongs to the identity that made the first request, and the replay changes nothing |
| API-08 | `POST …/{id}/reactivate` is added next to `…/deactivate`, so a mistaken deactivation can be undone without support |
| API-09 | Settings and numbering reads follow the API-01 visibility rule (membership covering the company), with no 05 permission; company identifiers are INTERNAL (FR-ORG-03) |
| API-10 | Only `SUSPENDED` tenants refuse commands. `PROVISIONED` tenants accept them, because onboarding (P0.5c/e) has not yet moved any tenant to `ACTIVE` |
| API-11 | Denied commands (`404`) are recorded as `authz.target_not_found` like denied reads (API-02) |
| API-12 | Changing `buMandatory` needs `tenant.settings.manage` in addition to `tenant.org.manage` (05 lists the BU-mandatory flag under settings) |

P0.5c decisions, approved by the PO on 2026-12-24 ([P0.5c report](phase-reports/P0.5c-report.md)):

| ID | Item |
|---|---|
| API-13 | The link carries the token in the URL fragment, which browsers never send to a server; the page removes it from the address bar and sends it only in a POST body |
| API-14 | Preview tells the token holder whether the address already has an account, because the screen needs it. Nobody without a valid token learns this |
| API-15 | An existing account accepts only while signed in as that address. The link alone never gives access to an existing account |
| API-16 | Failed previews and accept attempts share the approved limit of 20 per address in 15 minutes. Invitation limits are counted after the permission check, so users without the permission cannot use up the tenant's allowance; a replayed create also counts |
| API-17 | `LAST_OWNER` is checked before the owner rule: an Administrator who tries to remove the only Owner gets `LAST_OWNER`, otherwise `FORBIDDEN` |
| API-18 | Disabling needs a reason (≤ 200 characters), kept in the audit trail |
| API-19 | A disabled user is enabled again with their previous roles; inviting them answers `already_member` |

P0.5d decisions, approved on 2026-12-24 ([P0.5d report](phase-reports/P0.5d-report.md)):

| ID | Item |
|---|---|
| API-20 | The limit per address answers `204` like everything else and is only recorded. A visible limit would tell a stranger that somebody asked for that address. The limit per client address answers `429` |
| API-21 | Completing a reset opens no session. It clears the cookies and signs out another account in the same browser |
| API-22 | One error for both emailed links. **PO change of 2026-12-24:** the neutral code `LINK_INVALID` replaces `INVITATION_INVALID` for invitations and password resets |
| API-23 | A completed reset clears the failed sign-in counters of that account, so its owner can sign in at once. The limits on the second factor stay |
| API-24 | Owners are told as in §6.3. First set-up and new recovery codes are not on the list of FR-NOTIF-06 for Owners, so only the person is told |
| API-25 | No email for a new session: FR-NOTIF-06 does not list it |
| API-26 | No preview of a reset link, and no check that the new password differs from the old one: that answer would let whoever holds the link test guesses of the old password |
| API-27 | **P0.5e, proposed.** No `Idempotency-Key` on provisioning, unlike other creates (§1.2): the tenant code is unique, so a repeat answers `duplicate` and creates nothing |
| API-28 | **P0.5e, proposed.** An operator gets `404` on tenant routes, not `409 TENANT_SELECTION_REQUIRED`: there is no tenant they could select |
| API-29 | **P0.5e, proposed.** New permission `platform.identity.email_change`, because 05 had none for Q-12 |
| API-30 | **P0.5e, proposed.** The account is found by its exact current address only. There is no search for people on the platform |
| API-31 | **P0.5e, proposed.** The address change asks for a fresh authenticator code. Suspension asks for the typed tenant code only, as in the plan (e-5) |
| API-32 | **P0.5e, proposed.** The platform list shows registry data only. The audit list leaves out IP address and user agent; they stay in the database for an investigation |
| API-33 | **P0.5e, proposed.** Owner invitations by operators count against the approved invitation limits (50 per inviter and hour, 200 per tenant and day) |
| API-34 | **P0.5e, proposed.** Reading the platform audit trail is not itself recorded. FR-AUD does not ask for it |

## 9. Change log

| Version | Date | Summary |
|---|---|---|
| 0.5 | 2026-12-24 | P0.5e slice, written with the code: platform administration, platform audit trail, suspension, address change (§7); `displayName` in the invitation preview (§5.1); `platformRole` in the session; decisions API-27…API-34. Decisions and change log are now §8 and §9 |
| 0.4 | 2026-12-24 | P0.5d slice, written with the code: password reset and security emails (§6); decisions API-20…API-26. Decisions and change log are now §7 and §8 |
| 0.3 | 2026-12-24 | P0.5c slice, written with the code: users, roles, invitations, tenant security, accept flow (§5); decisions API-13…API-19 |
| 0.2 | 2026-12-22 | P0.5b slice, written with the code (strategy §8.7): organization management endpoints, lists, bodies, rules and errors, authorization order, audit actions (§4); decisions API-06…API-12. `IDEMPOTENCY_KEY_REUSED` added |
| 0.1.1 | 2026-12-22 | P0.5a implemented: ordering of `assignments`, permission codes and units made explicit; denied-read target types and the malformed-id case stated |
| 0.1 | 2026-12-22 | First version (PO decision Q-02): conventions as built in P0.3–P0.4, authorization conventions, proposed conventions for later slices, the as-built endpoint index, and the P0.5a slice (`/me/permissions`, `/roles`, organization-unit reads). Decisions API-01…API-05, approved by the PO the same day |
