import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { parseInput } from '../kernel/validation.js';
import { uuidString } from '../tenancy/org-routes.js';
import { command, inTenant, type OrgRouteDeps, pathId } from '../tenancy/route-support.js';
import {
  authorizeInvite,
  createInvitation,
  INVITATION_VIEW_STATUSES,
  listInvitations,
  resendInvitation,
  revokeInvitation,
} from './invitations.js';
import { disableMember, enableMember, listMembers, type RoleRequest, setRoles } from './members.js';
import { TENANT_ROLES } from './permissions.js';
import type { ScopeRef } from './role-assignments.js';
import { requestMeta, requireSession } from './routes.js';
import { normalizeEmail } from './service.js';
import { readTenantSecurity, updateTenantSecurity } from './tenant-security.js';

/**
 * User administration (P0.5c; 10 §5). The session is checked before the body is parsed, as for
 * the organization commands, and conventions follow API-03.
 */

const version = z.number().int().min(1);
/** A scope names exactly the unit of its level. There is no business-unit level (05 §1.2). */
const scope = z.discriminatedUnion('level', [
  z.object({ level: z.literal('T') }).strict(),
  z.object({ level: z.literal('C'), companyId: uuidString }).strict(),
  z.object({ level: z.literal('B'), branchId: uuidString }).strict(),
  z.object({ level: z.literal('W'), warehouseId: uuidString }).strict(),
]);
const role = z.object({ role: z.enum(TENANT_ROLES), scope }).strict();

export const emailAddress = z
  .string()
  .trim()
  .max(254)
  .regex(/^[^@\s]+@[^@\s]+\.[^@\s]+$/, 'invalid_format');

const NewInvitation = z
  .object({
    email: emailAddress,
    message: z.string().trim().max(500).nullable().optional(),
    roles: z.array(role).min(1).max(50),
  })
  .strict();
const Versioned = z.object({ version }).strict();
const SetRoles = z.object({ version, roles: z.array(role).max(50) }).strict();
const Disable = z.object({ version, reason: z.string().trim().min(1).max(200) }).strict();
const Security = z.object({ version, mfaRequiredForAll: z.boolean() }).strict();

const page = {
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().min(1).max(500).optional(),
};
const MemberQuery = z.object({ ...page, status: z.enum(['ACTIVE', 'DISABLED']).optional() });
const InvitationQuery = z.object({
  ...page,
  status: z.enum(INVITATION_VIEW_STATUSES).optional(),
});

/** Unit ids are compared as text, so they are stored lower case like every other id. */
function roleRequests(roles: z.output<typeof role>[]): RoleRequest[] {
  return roles.map((r) => ({
    role: r.role,
    scope: Object.fromEntries(
      Object.entries(r.scope).map(([k, v]) => [k, k === 'level' ? v : v.toLowerCase()]),
    ) as unknown as ScopeRef,
  }));
}

function listOptions<S extends string>(q: {
  limit: number;
  cursor?: string | undefined;
  status?: S | undefined;
}) {
  return {
    limit: q.limit,
    ...(q.cursor ? { cursor: q.cursor } : {}),
    ...(q.status ? { status: q.status } : {}),
  };
}

export function userRoutes(app: FastifyInstance, deps: OrgRouteDeps) {
  void app.register((child, _opts, next) => {
    child.addHook('preHandler', (req, _reply, done) => {
      try {
        requireSession(req);
        done();
      } catch (error) {
        done(error as Error);
      }
    });
    routes(child, deps);
    next();
  });
}

function routes(app: FastifyInstance, deps: OrgRouteDeps) {
  const update = { idempotent: false, status: 200 };

  /**
   * Checks the permission first, then counts the email against the limits: a caller who may
   * not invite cannot use up the tenant's allowance.
   */
  async function countEmail(req: FastifyRequest, roles: readonly { role: string }[]) {
    const { tenantId } = await inTenant(deps, req, (_tx, authz) => {
      authorizeInvite(authz, roles);
      return Promise.resolve();
    });
    await deps.auth.countInvitation(requireSession(req), tenantId, requestMeta(req));
  }

  app.get('/users', async (req) => {
    const q = parseInput(MemberQuery, req.query);
    const { identityId } = requireSession(req);
    const { result } = await inTenant(deps, req, (tx, authz) =>
      listMembers(tx, { authz, identityId }, listOptions(q)),
    );
    return result;
  });

  app.put('/users/:id/roles', (req, reply) => {
    const id = pathId(req);
    const body = parseInput(SetRoles, req.body);
    return command(deps, req, reply, update, (tx, caller) =>
      setRoles(tx, caller, id, { version: body.version, roles: roleRequests(body.roles) }),
    );
  });
  app.post('/users/:id/disable', (req, reply) => {
    const id = pathId(req);
    const body = parseInput(Disable, req.body);
    return command(deps, req, reply, update, (tx, caller) => disableMember(tx, caller, id, body));
  });
  app.post('/users/:id/enable', (req, reply) => {
    const id = pathId(req);
    const body = parseInput(Versioned, req.body);
    return command(deps, req, reply, update, (tx, caller) => enableMember(tx, caller, id, body));
  });

  app.get('/invitations', async (req) => {
    const q = parseInput(InvitationQuery, req.query);
    const { result } = await inTenant(deps, req, (tx, authz) =>
      listInvitations(tx, authz, listOptions(q)),
    );
    return result;
  });
  app.post('/invitations', async (req, reply) => {
    const body = parseInput(NewInvitation, req.body);
    const roles = roleRequests(body.roles);
    await countEmail(req, roles);
    return command(deps, req, reply, { idempotent: true, status: 201 }, (tx, caller) =>
      createInvitation(tx, caller, {
        email: normalizeEmail(body.email),
        message: body.message || null,
        roles,
      }),
    );
  });
  app.post('/invitations/:id/resend', async (req, reply) => {
    const id = pathId(req);
    const body = parseInput(Versioned, req.body);
    await countEmail(req, []);
    return command(deps, req, reply, update, (tx, caller) =>
      resendInvitation(tx, caller, id, body.version),
    );
  });
  app.post('/invitations/:id/revoke', (req, reply) => {
    const id = pathId(req);
    const body = parseInput(Versioned, req.body);
    return command(deps, req, reply, update, (tx, caller) =>
      revokeInvitation(tx, caller, id, body.version),
    );
  });

  app.get('/tenant/security', async (req) => {
    const { result } = await inTenant(deps, req, (tx, authz) => readTenantSecurity(tx, authz));
    return result;
  });
  app.patch('/tenant/security', (req, reply) => {
    const body = parseInput(Security, req.body);
    return command(deps, req, reply, update, (tx, caller) =>
      updateTenantSecurity(tx, caller, body),
    );
  });
}
