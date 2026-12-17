# ADR-008 — File storage approach

| Field | Value |
|---|---|
| Status | **Proposed** (2026-12-16) |
| Deciders | Product Owner (approval); Product Architect (proposal) |
| Related | [08 §9.4](../08-system-architecture.md#94-attachments-imports-and-exports) |

## Context
Any transactional document accepts attachments. Attachments on posted documents can be added but not removed, and all changes are audited (SD-12). Exports, import files and tenant data exports (ORG-06) are files. Data must be encrypted at rest (NFR-SEC-09). RESTRICTED material must be handled according to its classification (NFR-SEC-11). Access must follow the parent document's permission and scope.

## Problem
Where are files stored, and how is access controlled, so that files obey the same authorization as their parent records?

## Options considered
1. **Database `bytea` / large objects.**
2. **Local filesystem** of the API host.
3. **S3-compatible object storage, private bucket, access mediated by the API** (upload and download stream through the API after authorization).
4. **S3-compatible object storage with presigned URLs** issued after authorization.

## Decision
**Option 3.**
- Private buckets with server-side encryption, and versioning on the attachments bucket.
- Object keys are random and tenant-prefixed; buckets are never public.
- **Upload:** authorize on the parent document → validate size and type allow-list → stream to storage (no transaction open) → insert metadata and audit in one transaction → a sweeper deletes orphans.
- **Download:** authorize on the parent document → stream with `Content-Disposition: attachment`; downloads of RESTRICTED material are audited.
- **Presigned URLs (Option 4)** are a possible later optimization for large exports only, with very short lifetimes. They are not used in the MVP.

## Rationale
- **Keeps the database lean.** Option 1 bloats backups and partitions.
- **Works with stateless replicas.** Option 2 breaks statelessness (NFR-PERF-04) and backups.
- **Every access is authorized and audited at the time of access.** Presigned URLs are bearer tokens valid until expiry, which weakens the "authorize on every request" principle (AZ-04).
- **Bounded by the S3 API.** Behind an S3-API adapter, vendors are swappable. This matters because the MinIO Community Edition is no longer maintained upstream (08 AR-09).

## Consequences
- **Positive:** consistent authorization; no public objects; simple backups (bucket versioning plus database metadata).
- **Negative:** download bandwidth passes through the API, which is acceptable at portfolio scale; orphan cleanup is needed; there are two stores to keep consistent (mitigated by write-object-first ordering and the sweeper).
- **Deferred to 11:** size limits, allowed types, export-file retention, and whether malware scanning is required.

## Related requirements
SD-12, ORG-06, NFR-SEC-09, NFR-SEC-11, NFR-PERF-04, AZ-04, FR-ORG-06, FR-RPT-03, FR-MDM-08, FR-AUD-10; workflow W25; UX-FRM-10.
