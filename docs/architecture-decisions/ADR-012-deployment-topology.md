# ADR-012 — Deployment topology and environments

| Field | Value |
|---|---|
| Status | **Proposed** (2026-12-16) |
| Deciders | Product Owner (approval); Product Architect (proposal) |
| Related | [08 §14](../08-system-architecture.md#14-deployment-architecture) |

## Context
STOCKWISE is a portfolio deployment with no SLA, RPO or RTO, but backup and restore must be documented and tested (D-01, NFR-REL-05). The application tier must be stateless and horizontally scalable (NFR-PERF-04). Other needs: secrets in a secret store (NFR-SEC-08), encryption in transit and at rest (NFR-SEC-09), metrics and alerting (NFR-MNT-02), feature flags (NFR-MNT-03) and versioned migrations (NFR-MNT-04). This deliverable deploys nothing.

## Problem
Which environment set and runtime topology demonstrate production-minded practice at minimal operational cost?

## Options considered
1. Everything self-hosted on one VM (including PostgreSQL and object storage).
2. **Container host for the application (reverse proxy, 2 API instances, 1 worker) plus managed PostgreSQL, managed object storage, a secret store and an SMTP relay.**
3. Kubernetes cluster.
4. Platform-as-a-service for everything.

## Decision
**Option 2**, with four environments: local development (Compose for dependencies), CI (ephemeral PostgreSQL via Testcontainers), staging/demo, and production-like portfolio.
- **Production-like:** reverse proxy (Caddy or the platform's managed edge) with automatic TLS; **two API instances** to demonstrate statelessness; one worker; a managed PostgreSQL primary with encrypted storage and automated backups (point-in-time recovery where offered); a nightly logical dump to separate storage; a managed S3-compatible store with versioning; secrets injected at start.
- **Migrations** run as a separate step with the migration role, using expand/contract changes for rolling restarts.
- **Restore drill:** documented, and validated with the integrity checks.

Vendors are selected in 12.

## Rationale
- **Managed data services** remove the riskiest operational duties (database backups, storage durability) for a small team. The container host keeps application control and portability.
- **Option 1** concentrates backup risk; **Option 3** is operationally heavy without a requirement; **Option 4** can be adopted later because the image is platform-neutral.

## Consequences
- **Positive:** realistic, demonstrable topology; low cost; a clear restore story.
- **Negative:** the single database primary is a single point of failure, accepted (no SLA, 08 AR-08); some vendor dependence for managed services (mitigated by standard protocols).
- **Follow-ups:** the backup and restore runbook; alert rules; a load-test environment sized to back any capacity claim (PRD §12.3 claim policy).

## Related requirements
D-01, NFR-REL-05, NFR-PERF-04, NFR-SEC-08, NFR-SEC-09, NFR-MNT-02, NFR-MNT-03, NFR-MNT-04, PRD §12.3, PRD §17 (P4 restore-drill gate).
