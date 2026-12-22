import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Kysely, Transaction } from 'kysely';
import { recordSecurityEvent } from '../audit/security-events.js';
import { defineAuditPolicy } from '../audit/policy.js';
import type { Database } from '../db/schema.js';
import { withTenantTransaction } from '../db/tenant-context.js';
import { loadAuthorizer, type Authorizer } from '../iam/authorization.js';
import { requestMeta, requireSession } from '../iam/routes.js';
import type { AuthService } from '../iam/service.js';
import { AppError } from '../kernel/errors.js';
import { isUuid } from '../kernel/identity.js';
import { organizationTree, readBranch, readCompany, readWarehouse } from './organization.js';

/**
 * Organization-unit reads (P0.5a; 10 §3.3, API-01, API-02). Visibility follows the caller's
 * assignments; a unit outside them answers 404 exactly like a missing one (AZ-05), and every
 * such 404 on an id-addressed read is recorded as `authz.target_not_found` (BT-01).
 */

/** Allow-list for the denied-read event: the target type and id live in their own columns. */
const deniedReadPolicies = {
  company: defineAuditPolicy({ entityType: 'tenancy.company', metadata: {} }),
  branch: defineAuditPolicy({ entityType: 'tenancy.branch', metadata: {} }),
  warehouse: defineAuditPolicy({ entityType: 'tenancy.warehouse', metadata: {} }),
} as const;

type UnitKind = keyof typeof deniedReadPolicies;

export function orgRoutes(app: FastifyInstance, opts: { auth: AuthService; db: Kysely<Database> }) {
  const { auth, db } = opts;

  async function inTenant<T>(
    req: FastifyRequest,
    fn: (tx: Transaction<Database>, authz: Authorizer) => Promise<T>,
  ): Promise<{ result: T; identityId: string; tenantId: string }> {
    const session = requireSession(req);
    const ctx = await auth.tenantContextFor(session);
    const result = await withTenantTransaction(db, ctx, async (tx) =>
      fn(tx, await loadAuthorizer(tx, session.identityId)),
    );
    return { result, identityId: session.identityId, tenantId: ctx.tenantId };
  }

  function pathId(req: FastifyRequest): string {
    const id = (req.params as { id?: string }).id ?? '';
    if (!isUuid(id.toLowerCase())) {
      throw new AppError('REQUEST_ERROR', { fields: [{ field: 'id', code: 'invalid_format' }] });
    }
    return id.toLowerCase();
  }

  async function single<T>(
    req: FastifyRequest,
    kind: UnitKind,
    read: (tx: Transaction<Database>, authz: Authorizer, id: string) => Promise<T | null>,
  ): Promise<T> {
    const id = pathId(req);
    const { result, identityId, tenantId } = await inTenant(req, (tx, authz) =>
      read(tx, authz, id),
    );
    if (result !== null) return result;
    // Recorded on its own: the read changed nothing. Cross-tenant and unknown ids look the same.
    await recordSecurityEvent(
      db,
      { type: 'user', id: identityId },
      requestMeta(req),
      { action: 'authz.target_not_found', outcome: 'failure', subjectId: id, tenantId },
      deniedReadPolicies[kind],
    );
    throw new AppError('NOT_FOUND');
  }

  app.get('/org/units', async (req) => {
    const { result } = await inTenant(req, (tx, authz) => organizationTree(tx, authz));
    return { companies: result };
  });
  app.get('/org/companies/:id', (req) => single(req, 'company', readCompany));
  app.get('/org/branches/:id', (req) => single(req, 'branch', readBranch));
  app.get('/org/warehouses/:id', (req) => single(req, 'warehouse', readWarehouse));
}
