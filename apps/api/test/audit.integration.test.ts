import { randomBytes, randomUUID } from 'node:crypto';
import { type Kysely, sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tenantAuditPolicy } from '../src/audit/catalog.js';
import { defineAuditPolicy } from '../src/audit/policy.js';
import { AuditWriteError, listAuditForTarget, recordAudit } from '../src/audit/writer.js';
import { createDb, type Database } from '../src/db.js';
import {
  establishTenantContext,
  type TenantContext,
  withTenantTransaction,
} from '../src/db/tenant-context.js';
import { SERVICE_IDENTITIES, serviceActor, type Actor } from '../src/kernel/identity.js';
import { claimIdempotencyKey } from '../src/kernel/idempotency.js';
import { provisionTenant } from '../src/tenancy/tenant-registry.js';
import { integrationDb, pgFailure, SQLSTATE } from './support/integration.js';

/**
 * Core audit foundation against a real PostgreSQL (P0.3.2/P0.3.3; FR-AUD-01…03, 06…08).
 * Writes go through the production writer as app_runtime inside tenant transactions.
 */

const it_db = integrationDb();
const synth = (label: string) => `SYNTH-${label}-${randomBytes(8).toString('hex')}`;

const customerPolicy = defineAuditPolicy({
  entityType: 'test.customer',
  fields: {
    name: { classification: 'INTERNAL' },
    credit_limit: { classification: 'CONFIDENTIAL' },
    npwp: { classification: 'RESTRICTED' },
    bank_account: { classification: 'RESTRICTED', restricted: 'omit' },
    password_hash: { classification: 'SECRET' },
    note: { classification: 'INTERNAL' },
  },
  metadata: {
    reason: { classification: 'INTERNAL' },
    reset_token: { classification: 'SECRET' },
  },
});

describe.skipIf(!it_db)('audit writer (real PostgreSQL, app_runtime role)', () => {
  const cfg = it_db!;
  let platform: Kysely<Database>;
  let runtime: Kysely<Database>;
  let owner: Kysely<Database>;
  let admin: Kysely<Database>;
  let A: TenantContext;
  let B: TenantContext;
  const user: Actor = { type: 'user', id: randomUUID() };
  const ctx = (correlationId = `corr-${randomBytes(6).toString('hex')}`) => ({
    correlationId,
    ip: '203.0.113.7',
    userAgent: 'Mozilla/5.0 (test)',
  });

  const asA = <T>(fn: Parameters<typeof withTenantTransaction<T>>[2]) =>
    withTenantTransaction(runtime, A, fn);
  const asB = <T>(fn: Parameters<typeof withTenantTransaction<T>>[2]) =>
    withTenantTransaction(runtime, B, fn);

  beforeAll(async () => {
    platform = createDb(cfg.platformUrl, { applicationName: 'it-audit-platform' });
    runtime = createDb(cfg.runtimeUrl, { applicationName: 'it-audit-runtime' });
    owner = createDb(cfg.ownerUrl, { applicationName: 'it-audit-owner' });
    admin = createDb(cfg.adminUrl, { applicationName: 'it-audit-admin' });
    const s = randomBytes(3).toString('hex').toUpperCase();
    A = establishTenantContext(
      (await provisionTenant(platform, { code: `AUDA-${s}`, name: 'Audit A' })).id,
      'internal-harness',
    );
    B = establishTenantContext(
      (await provisionTenant(platform, { code: `AUDB-${s}`, name: 'Audit B' })).id,
      'internal-harness',
    );
  });

  afterAll(async () => {
    await Promise.all([platform, runtime, owner, admin].map((d) => d?.destroy()));
  });

  describe('transaction integration (FR-AUD-01, BR-AUD-01)', () => {
    it('the audit record commits together with the change it records', async () => {
      const target = randomUUID();
      const c = ctx();
      const result = await asA(async (tx) => {
        await claimIdempotencyKey(tx, A, { actorId: user.id, key: `k-${target}`, request: {} });
        return recordAudit(tx, customerPolicy, user, c, {
          action: 'test.customer.updated',
          targetId: target,
          before: { name: 'Old' },
          after: { name: 'New' },
        });
      });
      const rows = await asA((tx) => listAuditForTarget(tx, 'test.customer', target));
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        id: result.id,
        tenant_id: A.tenantId,
        actor_type: 'user',
        actor_id: user.id,
        action: 'test.customer.updated',
        target_type: 'test.customer',
        target_id: target,
        correlation_id: c.correlationId,
        ip: '203.0.113.7',
        user_agent: 'Mozilla/5.0 (test)',
        changes: { name: { before: 'Old', after: 'New' } },
        metadata: {},
      });
      expect(rows[0]?.occurred_at).toBeInstanceOf(Date);
      const keys = await asA((tx) =>
        tx
          .selectFrom('kernel.idempotency_records')
          .where('idempotency_key', '=', `k-${target}`)
          .select('id')
          .execute(),
      );
      expect(keys).toHaveLength(1);
    });

    it('when the change fails after auditing, the audit record rolls back too', async () => {
      const target = randomUUID();
      await expect(
        asA(async (tx) => {
          await recordAudit(tx, customerPolicy, user, ctx(), {
            action: 'test.customer.updated',
            targetId: target,
            after: { name: 'X' },
          });
          throw new Error('business rule failed after audit');
        }),
      ).rejects.toThrow('business rule failed');
      expect(await asA((tx) => listAuditForTarget(tx, 'test.customer', target))).toEqual([]);
    });

    it('when the audit write fails, the business change is aborted', async () => {
      const key = `abort-${randomUUID()}`;
      const failure = await pgFailure(
        asA(async (tx) => {
          await claimIdempotencyKey(tx, A, { actorId: user.id, key, request: {} });
          await recordAudit(
            tx,
            customerPolicy,
            user,
            { ...ctx(), ip: 'not-an-ip' },
            {
              action: 'test.customer.updated',
              targetId: randomUUID(),
            },
          );
        }),
      );
      expect(failure.code).toBe(SQLSTATE.invalidTextRepresentation);
      const keys = await asA((tx) =>
        tx
          .selectFrom('kernel.idempotency_records')
          .where('idempotency_key', '=', key)
          .select('id')
          .execute(),
      );
      expect(keys).toEqual([]);
    });

    it('requires a transaction with tenant context', async () => {
      const outside = await pgFailure(
        runtime
          .transaction()
          .execute((tx) =>
            recordAudit(tx, customerPolicy, user, ctx(), { action: 'test.customer.updated' }),
          ),
      );
      expect(outside.code).toBe(SQLSTATE.insufficientPrivilege);
      expect(outside.message).toMatch(/tenant context is not set/);
      await expect(
        recordAudit(runtime as never, customerPolicy, user, ctx(), {
          action: 'test.customer.updated',
        }),
      ).rejects.toThrow(AuditWriteError);
    });

    it('rejects undefined policies, bad actors, actions and correlation ids before writing', async () => {
      const bad = [
        () =>
          recordAudit(undefined as never, { ...customerPolicy }, user, ctx(), { action: 'a.b' }),
      ];
      await expect(bad[0]!()).rejects.toThrow(/UNDEFINED_POLICY/);
      await asA(async (tx) => {
        await expect(
          recordAudit(tx, customerPolicy, { type: 'user', id: 'not-a-uuid' }, ctx(), {
            action: 'a.b',
          }),
        ).rejects.toThrow(/INVALID_ACTOR/);
        await expect(
          recordAudit(tx, customerPolicy, { type: 'service', id: 'system:root' as never }, ctx(), {
            action: 'a.b',
          }),
        ).rejects.toThrow(/INVALID_ACTOR/);
        await expect(
          recordAudit(tx, customerPolicy, user, ctx(), { action: 'Updated Customer' }),
        ).rejects.toThrow(/INVALID_ACTION/);
        await expect(
          recordAudit(tx, customerPolicy, user, { correlationId: 'x' }, { action: 'a.b' }),
        ).rejects.toThrow(/INVALID_CORRELATION_ID/);
      });
    });
  });

  describe('content and attribution (FR-AUD-02)', () => {
    it('records a service identity acting on behalf of a user, with company and correlation', async () => {
      const target = randomUUID();
      const companyId = randomUUID();
      const initiator = randomUUID();
      await asA((tx) =>
        recordAudit(
          tx,
          tenantAuditPolicy,
          serviceActor(SERVICE_IDENTITIES.jobRuntime, initiator),
          ctx('job-corr-0001'),
          {
            action: 'tenancy.tenant.language_changed',
            targetId: target,
            companyId,
            before: { default_language: 'en' },
            after: { default_language: 'id' },
            metadata: { reason: 'company preference' },
          },
        ),
      );
      const [row] = await asA((tx) => listAuditForTarget(tx, 'tenancy.tenant', target));
      expect(row).toMatchObject({
        actor_type: 'service',
        actor_id: 'system:job-runtime',
        on_behalf_of: initiator,
        company_id: companyId,
        correlation_id: 'job-corr-0001',
        changes: { default_language: { before: 'en', after: 'id' } },
        metadata: { reason: 'company preference' },
      });
    });

    it('stores timestamps as UTC instants', async () => {
      const target = randomUUID();
      const before = Date.now();
      await asA((tx) =>
        recordAudit(tx, customerPolicy, user, ctx(), {
          action: 'test.customer.viewed',
          targetId: target,
        }),
      );
      const r = await sql<{ tz: string; iso: string }>`
        select current_setting('TimeZone') as tz,
               to_char(occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS') as iso
        from audit.audit_events where target_id = ${target}`.execute(admin);
      const at = new Date(`${r.rows[0]?.iso}Z`).getTime();
      expect(Math.abs(at - before)).toBeLessThan(60_000);
    });
  });

  describe('synthetic secrets never reach persisted records (PO rules 1–8, FR-AUD-06)', () => {
    it('scans every persisted audit column for the synthetic values', async () => {
      const secrets = {
        passwordHash: synth('PWHASH'),
        oldPasswordHash: synth('OLDPW'),
        resetToken: synth('RESET'),
        unknownField: synth('UNKNOWN'),
        nested: synth('NESTED'),
        cookie: synth('COOKIE'),
        jwt: `eyJ${randomBytes(9).toString('base64url')}.${randomBytes(12).toString('base64url')}.${randomBytes(12).toString('base64url')}`,
        bearer: synth('BEARER'),
      };
      const target = randomUUID();
      const result = await asA((tx) =>
        recordAudit(
          tx,
          customerPolicy,
          user,
          { ...ctx(), userAgent: `curl/8 Authorization: Bearer ${secrets.bearer}` },
          {
            action: 'test.customer.updated',
            targetId: target,
            before: {
              name: 'PT Lama',
              password_hash: secrets.oldPasswordHash,
              npwp: '012345678901000',
              bank_account: '1234567890',
            },
            after: {
              name: 'PT Baru',
              credit_limit: '5000000.00',
              password_hash: secrets.passwordHash,
              npwp: '012345678909999',
              bank_account: '9999999999',
              note: `pasted ${secrets.jwt}`,
              session_cookie: secrets.cookie,
              brand_new_field: secrets.unknownField,
              address: { line1: 'Jl. Contoh', token: secrets.nested },
            },
            metadata: {
              reason: 'customer request',
              reset_token: secrets.resetToken,
              raw_request_body: { password: secrets.passwordHash },
            },
          },
        ),
      );
      expect(result.redaction.secret.sort()).toEqual(['password_hash', 'reset_token']);

      // Whole-row text as the database stores it, read with full privileges.
      const r = await sql<{ row: string }>`
        select row_to_json(e)::text as row from audit.audit_events e where id = ${result.id}`.execute(
        admin,
      );
      const stored = r.rows[0]?.row ?? '';
      expect(stored.length).toBeGreaterThan(0);
      for (const [label, value] of Object.entries(secrets)) {
        expect(stored, label).not.toContain(value);
      }
      expect(stored).not.toContain('SYNTH-');

      const [row] = await asA((tx) => listAuditForTarget(tx, 'test.customer', target));
      expect(row?.changes).toEqual({
        name: { before: 'PT Lama', after: 'PT Baru' },
        credit_limit: { after: '5000000.00' },
        password_hash: { changed: true },
        npwp: { before: '••••1000', after: '••••9999' },
        bank_account: { changed: true },
        note: { after: '[REDACTED]' },
      });
      expect(row?.metadata).toEqual({ reason: 'customer request' });
      expect(row?.user_agent).toBe('[REDACTED]');
    });

    it('the database rejects non-object JSON in changes and metadata', async () => {
      const f = await pgFailure(
        asA((tx) =>
          tx
            .insertInto('audit.audit_events')
            .values({
              actor_type: 'user',
              actor_id: user.id,
              action: 'test.raw.insert',
              target_type: 'test.raw',
              correlation_id: 'corr-raw-0001',
              changes: JSON.stringify(['raw', 'array']),
              metadata: '{}',
            })
            .execute(),
        ),
      );
      expect(f.code).toBe('23514');
      expect(f.message).toMatch(/audit_events_changes_object/);
    });
  });

  describe('tenant isolation and immutability (FR-AUD-03, ADR-002)', () => {
    it('a tenant sees only its own audit records', async () => {
      const target = randomUUID();
      await asA((tx) =>
        recordAudit(tx, customerPolicy, user, ctx(), {
          action: 'test.customer.viewed',
          targetId: target,
        }),
      );
      expect(await asB((tx) => listAuditForTarget(tx, 'test.customer', target))).toEqual([]);
      const all = await asB((tx) =>
        tx.selectFrom('audit.audit_events').select('tenant_id').execute(),
      );
      expect(all.every((r) => r.tenant_id === B.tenantId)).toBe(true);
    });

    it('a tenant cannot write an audit record into another tenant', async () => {
      const f = await pgFailure(
        asB((tx) =>
          sql`insert into audit.audit_events (tenant_id, actor_type, actor_id, action, target_type, correlation_id)
              values (${A.tenantId}, 'user', ${user.id}, 'test.forged.write', 'test.forged', 'corr-forged-01')`.execute(
            tx,
          ),
        ),
      );
      expect(f.code).toBe(SQLSTATE.insufficientPrivilege);
      expect(f.message).toMatch(/row-level security/);
    });

    it('the runtime role cannot update, delete or truncate audit records', async () => {
      for (const statement of [
        sql`update audit.audit_events set action = 'test.tampered.x'`,
        sql`delete from audit.audit_events`,
        sql`truncate audit.audit_events`,
      ]) {
        const f = await pgFailure(asA((tx) => statement.execute(tx)));
        expect(f.code).toBe(SQLSTATE.insufficientPrivilege);
        expect(f.message).toMatch(/permission denied for table audit_events/);
      }
    });

    it('a superuser cannot update, delete or truncate audit records (trigger)', async () => {
      for (const statement of [
        sql`update audit.audit_events set action = 'test.tampered.x'`,
        sql`delete from audit.audit_events`,
        sql`truncate audit.audit_events`,
      ]) {
        const f = await pgFailure(statement.execute(admin));
        expect(f.message).toMatch(/append-only/);
      }
      const n = await sql<{ n: number }>`select count(*)::int as n from audit.audit_events`.execute(
        admin,
      );
      expect(n.rows[0]?.n).toBeGreaterThan(0);
    });

    it('the owner sees no audit rows (forced RLS) and cannot truncate them', async () => {
      const upd = await sql`update audit.audit_events set action = 'test.tampered.x'`.execute(
        owner,
      );
      const del = await sql`delete from audit.audit_events`.execute(owner);
      expect(upd.numAffectedRows).toBe(0n);
      expect(del.numAffectedRows).toBe(0n);
      const f = await pgFailure(sql`truncate audit.audit_events`.execute(owner));
      expect(f.message).toMatch(/append-only/);
    });

    it('the platform role has no access to tenant audit records', async () => {
      const f = await pgFailure(sql`select count(*) from audit.audit_events`.execute(platform));
      expect(f.code).toBe(SQLSTATE.insufficientPrivilege);
    });

    it('runtime privileges on the audit table are exactly SELECT and INSERT', async () => {
      const r = await sql<{ privilege_type: string }>`
        select privilege_type from information_schema.role_table_grants
        where table_schema = 'audit' and table_name = 'audit_events' and grantee = 'app_runtime'
        order by 1`.execute(admin);
      expect(r.rows.map((x) => x.privilege_type)).toEqual(['INSERT', 'SELECT']);
    });
  });
});
