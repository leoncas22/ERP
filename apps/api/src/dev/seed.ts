import { createDb } from '../db.js';
import { establishTenantContext, withTenantTransaction } from '../db/tenant-context.js';
import { checkPasswordPolicy, hashPassword } from '../iam/password.js';
import { provisionTenant } from '../tenancy/tenant-registry.js';

/**
 * Development seed (P0.4): demo tenants, identities and memberships, so sign-in can be tried
 * before invitations (FR-IAM-01/02) exist. Refuses to run with NODE_ENV=production.
 *
 *   npm run dev:seed -w @stockwise/api
 *
 * Needs DATABASE_URL (app_runtime), DATABASE_PLATFORM_URL (app_platform) and SEED_PASSWORD
 * (the password every demo identity gets; it must satisfy the password policy). Nothing
 * secret is printed. Idempotent: existing tenants, identities and memberships are kept.
 */

const TENANTS = [
  { code: 'DEMO', name: 'PT Demo Nusantara' },
  { code: 'DEMO-2', name: 'CV Contoh Sejahtera' },
] as const;

const PEOPLE = [
  // Tenant Owner of DEMO: privileged, so MFA is mandatory (IAM-06).
  {
    email: 'owner@demo.stockwise.test',
    name: 'Dewi Owner',
    memberships: [{ tenant: 'DEMO', privileged: true }],
  },
  // Ordinary member of two tenants: exercises the tenant switcher; MFA optional.
  {
    email: 'staff@demo.stockwise.test',
    name: 'Budi Staff',
    memberships: [
      { tenant: 'DEMO', privileged: false },
      { tenant: 'DEMO-2', privileged: false },
    ],
  },
] as const;

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production')
    throw new Error('dev:seed refuses to run in production');
  const runtimeUrl = process.env.DATABASE_URL;
  const platformUrl = process.env.DATABASE_PLATFORM_URL;
  const password = process.env.SEED_PASSWORD;
  if (!runtimeUrl || !platformUrl || !password) {
    throw new Error('DATABASE_URL, DATABASE_PLATFORM_URL and SEED_PASSWORD are required');
  }
  const issue = checkPasswordPolicy(password);
  if (issue) throw new Error(`SEED_PASSWORD violates the password policy: ${issue}`);

  const platform = createDb(platformUrl, { applicationName: 'stockwise-seed' });
  const runtime = createDb(runtimeUrl, { applicationName: 'stockwise-seed' });
  try {
    const tenantIds = new Map<string, string>();
    for (const t of TENANTS) {
      const existing = await platform
        .selectFrom('tenancy.tenants')
        .select('id')
        .where('code', '=', t.code)
        .executeTakeFirst();
      const id =
        existing?.id ?? (await provisionTenant(platform, { code: t.code, name: t.name })).id;
      await platform
        .updateTable('tenancy.tenants')
        .set({ status: 'ACTIVE' })
        .where('id', '=', id)
        .execute();
      tenantIds.set(t.code, id);
    }

    const hash = await hashPassword(password);
    for (const p of PEOPLE) {
      const found = await runtime
        .selectFrom('iam.identities')
        .select('id')
        .where('email', '=', p.email)
        .executeTakeFirst();
      const identityId =
        found?.id ??
        (
          await runtime
            .insertInto('iam.identities')
            .values({ email: p.email, display_name: p.name, password_hash: hash })
            .returning('id')
            .executeTakeFirstOrThrow()
        ).id;
      for (const m of p.memberships) {
        const ctx = establishTenantContext(tenantIds.get(m.tenant)!, 'internal-harness');
        await withTenantTransaction(runtime, ctx, async (tx) => {
          await tx
            .insertInto('iam.memberships')
            .values({ identity_id: identityId, privileged: m.privileged })
            .onConflict((oc) => oc.columns(['tenant_id', 'identity_id']).doNothing())
            .execute();
        });
      }
      process.stdout.write(`seeded ${p.email}${found ? ' (existing)' : ''}\n`);
    }
  } finally {
    await platform.destroy();
    await runtime.destroy();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(
    `dev:seed failed: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exit(1);
});
