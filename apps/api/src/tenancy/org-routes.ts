import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Transaction } from 'kysely';
import { z } from 'zod';
import type { Database } from '../db/schema.js';
import type { Authorizer } from '../iam/authorization.js';
import { isUuid } from '../kernel/identity.js';
import { parseInput } from '../kernel/validation.js';
import { listUnits, readNumbering, readSettings, readUnit, type UnitKind } from './management.js';
import { organizationTree } from './organization.js';
import { inTenant, type OrgRouteDeps, pathId, recordNotFound } from './route-support.js';

/**
 * Organization reads (P0.5a, P0.5b; 10 §3.3, §4). Visibility follows the caller's assignments;
 * a unit outside them answers 404 exactly like a missing one (AZ-05), and every such 404 on an
 * id-addressed read is recorded as `authz.target_not_found` (API-02, BT-01).
 */

export const ORG_RESOURCES: readonly (readonly [string, UnitKind])[] = [
  ['companies', 'company'],
  ['branches', 'branch'],
  ['business-units', 'business_unit'],
  ['warehouses', 'warehouse'],
  ['tax-locations', 'tax_location'],
];

export const uuidString = z.string().refine((v) => isUuid(v.toLowerCase()), 'invalid_format');

/** API-03 list query: limit 1–200 (default 50), opaque cursor, optional filters. */
const ListQuery = z
  .object({
    limit: z.coerce.number().int().min(1).max(200).default(50),
    cursor: z.string().min(1).max(500).optional(),
    status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
    companyId: uuidString.optional(),
    branchId: uuidString.optional(),
  })
  .strict();

type Read<T> = (tx: Transaction<Database>, authz: Authorizer, id: string) => Promise<T | null>;

export function orgRoutes(app: FastifyInstance, deps: OrgRouteDeps) {
  async function single<T>(req: FastifyRequest, kind: UnitKind, read: Read<T>): Promise<T> {
    const id = pathId(req);
    const { result } = await inTenant(deps, req, (tx, authz) => read(tx, authz, id));
    if (result !== null) return result;
    // Recorded on its own: the read changed nothing. Cross-tenant and unknown ids look the same.
    return recordNotFound(deps, req, kind, id);
  }

  app.get('/org/units', async (req) => {
    const { result } = await inTenant(deps, req, (tx, authz) => organizationTree(tx, authz));
    return { companies: result };
  });

  for (const [path, kind] of ORG_RESOURCES) {
    app.get(`/org/${path}`, async (req) => {
      const q = parseInput(ListQuery, req.query);
      const { result } = await inTenant(deps, req, (tx, authz) =>
        listUnits(tx, authz, kind, {
          limit: q.limit,
          ...(q.cursor ? { cursor: q.cursor } : {}),
          ...(q.status ? { status: q.status } : {}),
          ...(q.companyId ? { companyId: q.companyId.toLowerCase() } : {}),
          ...(q.branchId ? { branchId: q.branchId.toLowerCase() } : {}),
        }),
      );
      return result;
    });
    app.get(`/org/${path}/:id`, (req) =>
      single(req, kind, (tx, authz, id) => readUnit(tx, authz, kind, id)),
    );
  }

  app.get('/org/companies/:id/settings', (req) =>
    single(req, 'company', (tx, authz, id) => readSettings(tx, authz, id, new Date())),
  );
  app.get('/org/companies/:id/numbering', (req) =>
    single(req, 'company', (tx, authz, id) => readNumbering(tx, authz, id)),
  );
}
