import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Kysely } from 'kysely';
import { z } from 'zod';
import { listPlatformEvents } from '../audit/platform-events.js';
import { defineAuditPolicy } from '../audit/policy.js';
import { recordSecurityEvent } from '../audit/security-events.js';
import type { Database } from '../db/schema.js';
import { changeEmail, UnknownAccount } from '../iam/email-change.js';
import type { PlatformCaller } from '../iam/owner-invitations.js';
import { operatorHolds, type PermissionCode } from '../iam/permissions.js';
import { displayNames } from '../iam/platform-operators.js';
import { requestMeta, requireSession } from '../iam/routes.js';
import { type AuthService, normalizeEmail } from '../iam/service.js';
import type { ActiveSession } from '../iam/sessions.js';
import { emailAddress } from '../iam/user-routes.js';
import { AppError } from '../kernel/errors.js';
import { parseInput } from '../kernel/validation.js';
import { decodeCursor, encodeCursor } from '../tenancy/management.js';
import { uuidString } from '../tenancy/org-routes.js';
import { pathId } from '../tenancy/route-support.js';
import { changeTenantStatus, inviteOwnerAgain, listTenants, provision } from './tenants.js';

/**
 * Platform administration (P0.5e; 10 §7). The permission is checked before the body is read, so
 * everybody who is not an operator gets the same 403. These routes work on the registry
 * connection (app_platform), which has no access to tenant business data (AZ-09).
 */

export interface PlatformRouteDeps {
  auth: AuthService;
  /** Runtime connection: security events only. */
  db: Kysely<Database>;
  platformDb: Kysely<Database>;
}

const ownerName = z.string().trim().min(1).max(120);
const NewTenant = z
  .object({
    code: z.string().regex(/^[A-Z0-9-]{3,20}$/),
    name: z.string().trim().min(1).max(200),
    defaultLanguage: z.enum(['en', 'id']).default('en'),
    ownerEmail: emailAddress,
    ownerName,
  })
  .strict();
const Owner = z.object({ ownerEmail: emailAddress, ownerName }).strict();
/** SD-11: a reason somebody can understand later. */
const reason = z.string().trim().min(5).max(500);
const StatusChange = z.object({ reason, confirmation: z.string().max(100) }).strict();
const EmailChange = z
  .object({
    currentEmail: emailAddress,
    newEmail: emailAddress,
    confirmation: z.string().max(254),
    reason,
    code: z.string().min(1).max(64),
  })
  .strict();

const page = {
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().min(1).max(500).optional(),
};
const TenantQuery = z.object({
  ...page,
  status: z.enum(['PROVISIONED', 'ACTIVE', 'SUSPENDED']).optional(),
  search: z.string().trim().max(100).optional(),
});
const AuditQuery = z.object({
  ...page,
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  action: z
    .string()
    .regex(/^platform(\.[a-z][a-z0-9_]*){2}$/)
    .optional(),
  tenantId: uuidString.optional(),
});
/** P0.5 plan §4: at most 366 days per query. */
const MAX_RANGE_MS = 366 * 24 * 60 * 60_000;

const deniedPolicy = defineAuditPolicy({
  entityType: 'platform.console',
  metadata: { permission: { classification: 'INTERNAL' } },
});

export function platformRoutes(app: FastifyInstance, deps: PlatformRouteDeps): void {
  const { auth, platformDb } = deps;

  /** The operator making this request; anybody else is refused and recorded. */
  async function operator(
    req: FastifyRequest,
    permission: PermissionCode,
  ): Promise<PlatformCaller & { session: ActiveSession }> {
    const session = requireSession(req);
    const ctx = requestMeta(req);
    if ((await auth.platformRole(session)) === 'PSA' && operatorHolds(permission)) {
      return { session, actor: { type: 'user', id: session.identityId }, ctx };
    }
    await recordSecurityEvent(
      deps.db,
      { type: 'user', id: session.identityId },
      ctx,
      {
        action: 'authz.permission_denied',
        outcome: 'failure',
        tenantId: session.activeTenantId,
        metadata: { permission },
      },
      deniedPolicy,
    );
    throw new AppError('FORBIDDEN');
  }

  app.get('/platform/tenants', async (req) => {
    await operator(req, 'platform.tenant.view');
    const q = parseInput(TenantQuery, req.query);
    return listTenants(platformDb, {
      limit: q.limit,
      ...(q.cursor ? { cursor: q.cursor } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.search ? { search: q.search } : {}),
    });
  });

  app.post('/platform/tenants', async (req, reply) => {
    const caller = await operator(req, 'platform.tenant.provision');
    const body = parseInput(NewTenant, req.body);
    await auth.countOwnerInvitation(caller.session, null, requestMeta(req));
    const tenant = await provision(platformDb, caller, {
      code: body.code,
      name: body.name,
      defaultLanguage: body.defaultLanguage,
      owner: { email: normalizeEmail(body.ownerEmail), name: body.ownerName },
    });
    return reply.code(201).send(tenant);
  });

  app.post('/platform/tenants/:id/owner-invitation', async (req) => {
    const caller = await operator(req, 'platform.tenant.provision');
    const id = pathId(req);
    const body = parseInput(Owner, req.body);
    await auth.countOwnerInvitation(caller.session, id, requestMeta(req));
    return inviteOwnerAgain(platformDb, caller, id, {
      email: normalizeEmail(body.ownerEmail),
      name: body.ownerName,
    });
  });

  for (const [verb, change] of [
    ['suspend', 'suspended'],
    ['reactivate', 'reactivated'],
  ] as const) {
    app.post(`/platform/tenants/:id/${verb}`, async (req) => {
      const caller = await operator(req, 'platform.tenant.suspend');
      const id = pathId(req);
      return changeTenantStatus(platformDb, caller, id, change, parseInput(StatusChange, req.body));
    });
  }

  app.post('/platform/identities/email-change', async (req, reply) => {
    const caller = await operator(req, 'platform.identity.email_change');
    const body = parseInput(EmailChange, req.body);
    const currentEmail = normalizeEmail(body.currentEmail);
    const newEmail = normalizeEmail(body.newEmail);
    if (normalizeEmail(body.confirmation) !== newEmail) {
      throw new AppError('VALIDATION_FAILED', {
        fields: [{ field: 'confirmation', code: 'mismatch' }],
      });
    }
    await auth.stepUp(caller.session, body.code, requestMeta(req));
    try {
      await changeEmail(platformDb, caller, { currentEmail, newEmail, reason: body.reason });
    } catch (error) {
      // Asking for addresses one by one must leave a trace.
      if (error instanceof UnknownAccount) {
        await recordSecurityEvent(deps.db, caller.actor, caller.ctx, {
          action: 'platform.identity.email_change',
          outcome: 'failure',
          metadata: { reason: 'unknown_account', attempted_email: currentEmail },
        });
      }
      throw error;
    }
    return reply.code(204).send();
  });

  app.get('/platform/audit', async (req) => {
    await operator(req, 'platform.audit.view');
    const q = parseInput(AuditQuery, req.query);
    const to = q.to ? new Date(q.to) : new Date(Date.now() + 1000);
    const from = q.from ? new Date(q.from) : new Date(to.getTime() - MAX_RANGE_MS);
    if (from >= to) {
      throw new AppError('VALIDATION_FAILED', { fields: [{ field: 'from', code: 'too_big' }] });
    }
    if (to.getTime() - from.getTime() > MAX_RANGE_MS) {
      throw new AppError('VALIDATION_FAILED', {
        fields: [{ field: 'from', code: 'range_too_long' }],
      });
    }
    const rows = await listPlatformEvents(platformDb, {
      from,
      to,
      limit: q.limit + 1,
      ...(q.action ? { action: q.action } : {}),
      ...(q.tenantId ? { tenantId: q.tenantId.toLowerCase() } : {}),
      ...(q.cursor ? { after: eventCursor(q.cursor) } : {}),
    });
    const items = rows.slice(0, q.limit);
    const names = await displayNames(
      platformDb,
      items.map((r) => r.actor_id),
    );
    const last = items.at(-1);
    return {
      items: items.map((r) => ({
        id: r.id,
        occurredAt: r.occurred_at.toISOString(),
        actor: { type: r.actor_type, id: r.actor_id, name: names.get(r.actor_id) ?? null },
        action: r.action,
        target: { type: r.target_type, id: r.target_id },
        tenant: r.tenant_id ? { id: r.tenant_id, code: r.tenant_code, name: r.tenant_name } : null,
        changes: r.changes,
        metadata: r.metadata,
        correlationId: r.correlation_id,
      })),
      nextCursor: rows.length > q.limit && last ? encodeCursor(last.position, last.id) : null,
    };
  });
}

function eventCursor(cursor: string): [string, string] {
  const [position, id] = decodeCursor(cursor);
  if (!/^\d{1,16}$/.test(position)) {
    throw new AppError('REQUEST_ERROR', { fields: [{ field: 'cursor', code: 'invalid_format' }] });
  }
  return [position, id];
}
