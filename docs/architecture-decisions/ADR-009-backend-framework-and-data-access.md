# ADR-009 — Backend framework and data-access layer

| Field | Value |
|---|---|
| Status | **Proposed** (2026-12-16) |
| Deciders | Product Owner (approval); Product Architect (proposal) |
| Related | [08 §13.2](../08-system-architecture.md#132-backend) |

## Context
The backend is Node.js with TypeScript (PO direction). The architecture depends on explicit PostgreSQL features:
- `SELECT … FOR UPDATE` in a deterministic order (ADR-004);
- transaction-local settings for RLS (ADR-002);
- partitioned tables, check constraints and security-invoker views (ADR-007).

Request handling needs hooks for authentication, tenant context, authorization, audit correlation and structured, redacted logging (NFR-MNT-01).

## Problem
Which HTTP framework and data-access layer support these needs with the least friction and dependency weight?

## Options considered
- **HTTP:** Express 5; **Fastify**; NestJS.
- **Data access:** Prisma; Drizzle; **Kysely** (type-safe SQL builder); TypeORM; raw SQL.

## Decision
**Fastify** for HTTP, with **Express 5** as an acceptable fallback, and **Kysely** on node-postgres for data access. Validation uses Zod at the HTTP adapter. Migrations are versioned, forward-only SQL through Kysely's migrator.

## Rationale
- **Fastify:** built-in pino logging with redaction paths, lifecycle hooks for the context pipeline, plugin encapsulation that mirrors module boundaries, and schema-based validation.
  - Express 5 is mature and now handles async errors, but more middleware must be assembled. Because the HTTP layer is a thin adapter, the cost of choosing either is low.
  - NestJS's DI and decorator framework duplicates the module rules without adding enforcement.
- **Kysely:** SQL stays explicit and typed, locking and transaction-local settings are first-class, and there is no separate query engine.
  - Prisma makes per-transaction RLS context and lock ordering awkward.
  - Drizzle is a close alternative.
  - TypeORM's active-record patterns encourage hidden queries.

## Consequences
- **Positive:** predictable SQL for the integrity-critical paths; a small runtime footprint; typed queries.
- **Negative:** more hand-written SQL than with a full ORM; developers need SQL competence (an explicit portfolio goal).
- **Follow-ups:** repository conventions and a lint rule forbidding raw pool access outside `withTenantTransaction` (PC-09); migration conventions in 09.

## Related requirements
NFR-MNT-01, NFR-MNT-04, NFR-MNT-05, NFR-SEC-06, BR-REL-01…03, SD-07, SD-08; supports ADR-002, ADR-004 and ADR-007.
