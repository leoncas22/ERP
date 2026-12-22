import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Database } from '../db/schema.js';
import { withTenantTransaction } from '../db/tenant-context.js';
import { CATALOGS } from '../i18n/index.js';
import { AppError } from '../kernel/errors.js';
import { loadAuthorizer } from './authorization.js';
import { ASSIGNABLE_SCOPES, rolePermissions, TENANT_ROLES } from './permissions.js';
import { requireSession } from './routes.js';
import type { AuthService } from './service.js';

/**
 * RBAC reads (P0.5a; 10 §3.1–3.2). Both are tenant-scoped: the tenant comes from the session
 * and a re-verified ACTIVE membership, and the caller's assignments are loaded per request.
 */
export function rbacRoutes(
  app: FastifyInstance,
  opts: { auth: AuthService; db: Kysely<Database> },
) {
  const { auth, db } = opts;

  /** The caller's assignments and effective permissions: a UI hint, never trusted back. */
  app.get('/me/permissions', async (req) => {
    const session = requireSession(req);
    const ctx = await auth.tenantContextFor(session);
    const authz = await withTenantTransaction(db, ctx, (tx) =>
      loadAuthorizer(tx, session.identityId),
    );
    return {
      tenantId: ctx.tenantId,
      assignments: authz.assignments.map((a) => ({
        id: a.id,
        role: a.role,
        scope: {
          level: a.level,
          ...(a.companyId ? { companyId: a.companyId } : {}),
          ...(a.branchId ? { branchId: a.branchId } : {}),
          ...(a.warehouseId ? { warehouseId: a.warehouseId } : {}),
        },
      })),
      permissions: authz.summary(),
    };
  });

  /** The predefined role catalog (FR-IAM-04). Read-only by design: no role command exists. */
  app.get('/roles', async (req) => {
    const session = requireSession(req);
    const ctx = await auth.tenantContextFor(session);
    const authz = await withTenantTransaction(db, ctx, (tx) =>
      loadAuthorizer(tx, session.identityId),
    );
    if (!authz.holds('tenant.user.role_assign')) throw new AppError('FORBIDDEN');
    const names = CATALOGS[req.language].roles;
    return {
      items: TENANT_ROLES.map((code) => ({
        code,
        name: names[code],
        assignableScopes: [...ASSIGNABLE_SCOPES[code]],
        permissions: rolePermissions(code).map((p) => ({
          code: p.code,
          approvalMatrixOnly: p.kind === 'approval',
        })),
      })),
    };
  });
}
