# ADR-006 — Authentication and session architecture

| Field | Value |
|---|---|
| Status | **Proposed** (2026-12-16) |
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

## Related requirements
NFR-SEC-04, NFR-SEC-05, NFR-SEC-07, NFR-SEC-08, IAM-02, IAM-05, IAM-06, IAM-07, IAM-09, MFA-01…10, AUD-06, A-19, A-20; FR-IAM-02, FR-IAM-05, FR-IAM-06, FR-IAM-09, FR-MFA-01…10; workflows W03, W23; UX-SEC-01, UX-SEC-02, UX-SEC-03.
