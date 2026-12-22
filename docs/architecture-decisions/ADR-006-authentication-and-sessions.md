# ADR-006 — Authentication and session architecture

| Field | Value |
|---|---|
| Status | **Proposed** (2026-12-16). Option 3 implemented in P0.4 (2026-12-18). The concrete values below were **approved by the PO on 2026-12-22** ([strategy §8.4](../delivery-phase-strategy.md), PD-07). Formal acceptance of this ADR is still pending with A0 |
| Deciders | Product Owner (approval); Product Architect (proposal) |
| Related | [08 §12.1–12.3](../08-system-architecture.md#12-security-architecture) |

## Context
The baseline sets these authentication and session requirements:
- adaptive password hashing, breached-password screening, NIST-aligned throttling (NFR-SEC-04);
- TOTP MFA mandatory for privileged roles (IAM-06), recovery codes stored only as hashes (MFA-01);
- **immediate** revocation of sessions and refresh tokens on membership disable (IAM-05), password change and MFA reset across all tenants (MFA-07, NFR-SEC-05);
- secure HTTP-only cookies with idle and absolute timeouts (NFR-SEC-05);
- tokens never in logs or audit (AUD-06);
- one identity across tenants (IAM-07).

## Problem
Which session and token architecture meets immediate revocation, XSS and CSRF resistance and multi-tenant identity with the least complexity?

## Options considered
1. **Stateless JWT access token plus refresh token** (refresh in a cookie, access in memory).
2. **JWT plus a server-side deny-list** for revocation.
3. **Server-side sessions with opaque tokens**: a short-lived access token and a rotating refresh token, both in HTTP-only cookies, stored server-side only as hashes.

## Decision
**Option 3.**
- **Session record:** identity, idle and absolute expiry, MFA state and session family. Stored in PostgreSQL.
- **Access token:** short-lived cookie, validated per request against the session store, with no caching (FR-IAM-03).
- **Refresh token:** cookie scoped to the refresh path, **rotated on every use**. Reuse of a rotated token revokes the session family.
- **Cookie attributes:** `HttpOnly`, `Secure`, `SameSite=Lax` or stricter, host-only. Same-origin SPA and API.
- **CSRF:** a custom header plus an Origin check.
- **Credentials:** argon2id password hashes; the TOTP secret is encrypted at the application level (key from the secret store, versioned key id); recovery codes are salted hashes.
- **Step-up MFA** for sensitive actions.
- **MFA reset paths** T and P, with dual control for P, are implemented in IAM with atomic effects (08 §12.3).

## Rationale
- **Immediate revocation** is a hard requirement. With opaque server-side tokens, deleting or marking the session row takes effect on the next request. JWTs need a deny-list (Option 2), which is server state anyway, plus signing-key management.
- **No JavaScript-readable tokens**, which reduces XSS impact.
- **One indexed lookup per request** is acceptable at the targets (08 AR-07).

## Consequences
- **Positive:** simple and auditable revocation semantics; no key-rotation burden for token signing; consistent behavior across API replicas (state in PostgreSQL).
- **Negative:** a database read per request; sessions are tied to the STOCKWISE origin (no third-party token consumers; not needed in the MVP).
- **Values deferred to 11:** access-token lifetime, idle and absolute timeouts, refresh lifetime, step-up window, argon2id parameters, breached-password source (08 AI-05).

## Implementation notes (P0.4, 2026-12-18)

Code: `apps/api/src/iam/` (values in `policy.ts`, `password.ts`, `totp.ts`). Schema: [09 §5.6–5.9](../09-database-design.md). Evidence: [P0.4 report](../phase-reports/P0.4-report.md).

| Topic | As built |
|---|---|
| Tokens | Opaque 256-bit random access and refresh tokens; the database stores only their SHA-256 digests |
| Cookies | `__Host-sw_session` (access, `Path=/`) and `__Secure-sw_refresh` (`Path=/api/v1/auth/refresh`). Both `HttpOnly`, `Secure`, **`SameSite=Strict`** (stricter than the minimum above), host-only. `Max-Age` follows the idle window; validity is always decided server-side |
| Lifetimes (approved 2026-12-22) | Access 10 min · idle 30 min (refresh expiry, renewed on refresh) · absolute 12 h · unfinished sign-in steps (password → MFA → enrollment) 10 min |
| Refresh | Rotated on every use; old digests kept. Reuse within 20 s (two tabs) gets 204 without new cookies; later reuse revokes the session |
| Session states | `MFA_PENDING`, `MFA_ENROLLMENT_REQUIRED`, `MFA_REENROLLMENT_REQUIRED`, `AUTHENTICATED`. New tokens on every state change. Only `AUTHENTICATED` sessions refresh or read tenant data |
| Session family | Simplified to one session row: the session is the family. Reuse revokes that session |
| Invalidation | Sign-out → this session. New sign-in in the same browser → the previous session. Password change and MFA enrollment → every other session of the identity. Identity disabled → all sessions at once (lookup joins identity status). Membership disabled → tenant access ends on the next request (re-verified per request) |
| CSRF | Unsafe methods need an allowed `Origin` (or, only when `Origin` is absent, the `Referer` origin) from `APP_ORIGINS`, `Sec-Fetch-Site: same-origin` when the browser sends it, and the header `X-Stockwise-Request: 1`. Fails closed when `APP_ORIGINS` is empty |
| CORS | None: the API never sends `Access-Control-Allow-*`; the SPA and the API share one origin |
| Passwords | argon2id, m = 64 MiB, t = 3, p = 4 (RFC 9106 second recommended option); rehash on sign-in when parameters change. 15–128 characters (NIST SP 800-63B-4 single-factor minimum), NFKC-normalized, no composition rules; rejected if on the offline seed blocklist, structurally weak, or containing the email's local part. Unknown accounts are verified against a dummy hash to equalize timing |
| Breached-password source | Offline seed list (62 entries) plus structural checks. A maintained breach corpus, its source and update schedule are still open (AI-05, PD-08); the P0.5 plan proposes them |
| Throttling (approved 2026-12-22) | Fixed windows in PostgreSQL (shared by replicas): 5 failures per account+IP / 15 min; 20 per account / 1 h; 100 attempts per IP / 15 min; TOTP 5 / 15 min; recovery codes 5 / 1 h, then the factor is locked (423); password-change checks 5 / 15 min. Refusals are 429 with `Retry-After` |
| TOTP | RFC 6238, SHA-1, 6 digits, 30 s, ±1 step; a used step cannot be reused. Secret AES-256-GCM encrypted with a versioned key id (`MFA_ENCRYPTION_KEYS`, `MFA_ACTIVE_KEY_ID`), AAD binds key id and identity |
| Recovery codes | 10 codes, 80-bit, `xxxx-xxxx-xxxx-xxxx` Crockford base32, salted SHA-256. Using one forces re-enrollment. Regenerating replaces the whole set |
| MFA requirement | Any ACTIVE membership with the interim `privileged` flag (Tenant Owner / Administrator until P0.5 roles). An enrolled user is always challenged |
| Step-up | No time window: regenerating recovery codes and changing the password (when enrolled) each require a **fresh TOTP code** |
| Errors | Sign-in failures are one generic `AUTH_INVALID_CREDENTIALS` (401) whatever the cause |
| Audit | `audit.security_events` (global, insert-only, append-only); same allow-list and redaction rules as the tenant audit writer |

**Not built in P0.4:** invitations, password reset by email, MFA reset paths T and P (dual control), security notification emails, tenant-enforced MFA settings, platform roles. They need P0.5 roles and the notification channel.

## Related requirements
NFR-SEC-04, NFR-SEC-05, NFR-SEC-07, NFR-SEC-08, IAM-02, IAM-05, IAM-06, IAM-07, IAM-09, MFA-01…10, AUD-06, A-19, A-20; FR-IAM-02, FR-IAM-05, FR-IAM-06, FR-IAM-09, FR-MFA-01…10; workflows W03, W23; UX-SEC-01, UX-SEC-02, UX-SEC-03.
