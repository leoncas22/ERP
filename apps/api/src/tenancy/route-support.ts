import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Kysely, Transaction } from 'kysely';
import { defineAuditPolicy } from '../audit/policy.js';
import { recordSecurityEvent } from '../audit/security-events.js';
import type { Database } from '../db/schema.js';
import { withTenantTransaction, type TenantContext } from '../db/tenant-context.js';
import { loadAuthorizer, type Authorizer } from '../iam/authorization.js';
import { requestMeta, requireSession } from '../iam/routes.js';
import type { AuthService } from '../iam/service.js';
import { AppError } from '../kernel/errors.js';
import { claimIdempotencyKey, completeIdempotencyKey } from '../kernel/idempotency.js';
import { isUuid } from '../kernel/identity.js';
import {
  assertTenantWritable,
  type Caller,
  TargetNotFound,
  type TargetKind,
} from './management.js';

/**
 * Shared HTTP plumbing for organization reads and commands (10 §1, §4).
 */

/** Allow-list for the denied-access event: the target type and id live in their own columns. */
const DENIED_POLICIES: Record<TargetKind, ReturnType<typeof defineAuditPolicy>> = {
  company: defineAuditPolicy({ entityType: 'tenancy.company', metadata: {} }),
  branch: defineAuditPolicy({ entityType: 'tenancy.branch', metadata: {} }),
  business_unit: defineAuditPolicy({ entityType: 'tenancy.business_unit', metadata: {} }),
  warehouse: defineAuditPolicy({ entityType: 'tenancy.warehouse', metadata: {} }),
  tax_location: defineAuditPolicy({ entityType: 'tenancy.tax_business_location', metadata: {} }),
  membership: defineAuditPolicy({ entityType: 'iam.membership', metadata: {} }),
  invitation: defineAuditPolicy({ entityType: 'iam.invitation', metadata: {} }),
};

export interface OrgRouteDeps {
  auth: AuthService;
  db: Kysely<Database>;
}

interface TenantCall<T> {
  result: T;
  identityId: string;
  tenantId: string;
}

/** A tenant transaction with the caller's authorizer (tenant from the session only). */
export async function inTenant<T>(
  deps: OrgRouteDeps,
  req: FastifyRequest,
  fn: (tx: Transaction<Database>, authz: Authorizer, ctx: TenantContext) => Promise<T>,
): Promise<TenantCall<T>> {
  const session = requireSession(req);
  const ctx = await deps.auth.tenantContextFor(session);
  const result = await withTenantTransaction(deps.db, ctx, async (tx) =>
    fn(tx, await loadAuthorizer(tx, session.identityId), ctx),
  );
  return { result, identityId: session.identityId, tenantId: ctx.tenantId };
}

export function pathId(req: FastifyRequest): string {
  const id = (req.params as { id?: string }).id ?? '';
  if (!isUuid(id.toLowerCase())) {
    throw new AppError('REQUEST_ERROR', { fields: [{ field: 'id', code: 'invalid_format' }] });
  }
  return id.toLowerCase();
}

/**
 * Records an out-of-scope or unknown target (API-02, BT-01) on its own connection: the
 * request's transaction is rolled back, so the record must not depend on it.
 */
export async function recordNotFound(
  deps: OrgRouteDeps,
  req: FastifyRequest,
  kind: TargetKind,
  targetId: string,
): Promise<never> {
  const session = requireSession(req);
  const tenantId = session.activeTenantId;
  await recordSecurityEvent(
    deps.db,
    { type: 'user', id: session.identityId },
    requestMeta(req),
    { action: 'authz.target_not_found', outcome: 'failure', subjectId: targetId, tenantId },
    DENIED_POLICIES[kind],
  );
  throw new AppError('NOT_FOUND');
}

/** Constraint name → the request field it reports on (unique, foreign-key and check rules). */
const CONSTRAINT_FIELDS: Record<string, [string, string]> = {
  companies_code_key: ['code', 'duplicate'],
  branches_code_key: ['code', 'duplicate'],
  business_units_code_key: ['code', 'duplicate'],
  warehouses_code_key: ['code', 'duplicate'],
  tax_business_locations_code_key: ['code', 'duplicate'],
  tax_business_locations_nitku_key: ['nitku', 'duplicate'],
  tax_business_locations_one_head_office: ['isHeadOffice', 'duplicate'],
  document_prefixes_prefix_key: ['prefixes', 'duplicate'],
  branches_tax_location_fkey: ['taxLocationId', 'invalid_value'],
  companies_base_currency_locked: ['baseCurrency', 'invalid_value'],
  invitations_one_open: ['email', 'already_invited'],
};

/** Database rule violations become field errors; everything else passes through. */
export function mapDatabaseError(error: unknown): unknown {
  const e = error as { code?: unknown; constraint?: unknown };
  if (typeof e.code !== 'string' || !/^23/.test(e.code)) return error;
  const constraint = typeof e.constraint === 'string' ? e.constraint : '';
  if (constraint === 'companies_base_currency_locked') return new AppError('BASE_CURRENCY_LOCKED');
  const [field, code] = CONSTRAINT_FIELDS[constraint] ?? ['(root)', 'invalid'];
  return new AppError('VALIDATION_FAILED', { fields: [{ field, code }], cause: error });
}

const IDEMPOTENCY_KEY = /^[\x21-\x7e]{1,200}$/;

/**
 * Runs an organization command: tenant transaction, suspended-tenant check, optional
 * idempotency (create commands, API-03), database-error mapping, and the 404 record.
 */
export async function command<T>(
  deps: OrgRouteDeps,
  req: FastifyRequest,
  reply: FastifyReply,
  opts: { idempotent: boolean; status: number },
  fn: (tx: Transaction<Database>, caller: Caller) => Promise<T>,
): Promise<unknown> {
  let key: string | undefined;
  if (opts.idempotent) {
    const raw = req.headers['idempotency-key'];
    key = typeof raw === 'string' ? raw : undefined;
    if (!key || !IDEMPOTENCY_KEY.test(key)) {
      throw new AppError('REQUEST_ERROR', {
        fields: [{ field: 'Idempotency-Key', code: key ? 'invalid_format' : 'required' }],
      });
    }
  }
  const meta = requestMeta(req);
  try {
    const { result } = await inTenant(deps, req, async (tx, authz, ctx) => {
      const session = requireSession(req);
      await assertTenantWritable(tx);
      const caller: Caller = {
        actor: { type: 'user', id: session.identityId },
        ctx: meta,
        authz,
      };
      if (!key) return { status: opts.status, body: await fn(tx, caller) };
      // The fingerprint covers the route and the body; the key is per identity (09 §5.2).
      const claim = await claimIdempotencyKey(tx, ctx, {
        actorId: session.identityId,
        key,
        request: { route: req.routeOptions.url, params: req.params, body: req.body },
      });
      if (claim.kind === 'replay') {
        return { status: claim.responseStatus, body: claim.responseBody };
      }
      if (claim.kind === 'key_reused') throw new AppError('IDEMPOTENCY_KEY_REUSED');
      if (claim.kind === 'in_progress') throw new AppError('CONCURRENT_UPDATE');
      const body = await fn(tx, caller);
      await completeIdempotencyKey(tx, ctx, claim.recordId, { status: opts.status, body });
      return { status: opts.status, body };
    });
    return reply.code(result.status).send(result.body);
  } catch (error) {
    if (error instanceof TargetNotFound)
      return recordNotFound(deps, req, error.kind, error.targetId);
    throw mapDatabaseError(error);
  }
}
