import type { Transaction } from 'kysely';
import { createDb } from '../db.js';
import { ROLES, urlForRole } from '../db/bootstrap.js';
import type { Database } from '../db/schema.js';
import { establishTenantContext, withTenantTransaction } from '../db/tenant-context.js';
import { checkPasswordPolicy, hashPassword } from '../iam/password.js';
import { grantOperator } from '../iam/platform-operators.js';
import { assignRole, type ScopeRef } from '../iam/role-assignments.js';
import { SERVICE_IDENTITIES, serviceActor } from '../kernel/identity.js';
import {
  createBranch,
  createBusinessUnit,
  createCompany,
  createWarehouse,
} from '../tenancy/organization.js';
import { provisionTenant } from '../tenancy/tenant-registry.js';

/**
 * Development seed (P0.4, extended in P0.5a): demo tenants, their organization units,
 * identities, memberships and role assignments, so sign-in and scopes can be tried before
 * invitations (FR-IAM-01/02) exist. Refuses to run with NODE_ENV=production.
 *
 *   npm run dev:seed -w @stockwise/api
 *
 * Needs DATABASE_URL (app_runtime), DATABASE_PLATFORM_URL (app_platform) and SEED_PASSWORD
 * (the password every demo identity gets; it must satisfy the password policy). The platform
 * operators (P0.5e) also need the migration connection: DATABASE_MIGRATION_URL, or
 * DATABASE_ADMIN_URL with DB_OWNER_PASSWORD. Nothing secret is printed. Idempotent: existing
 * tenants, units, identities, memberships and roles are kept.
 */

const TENANTS = [
  { code: 'DEMO', name: 'PT Demo Nusantara' },
  { code: 'DEMO-2', name: 'CV Contoh Sejahtera' },
] as const;

type Seat =
  | { role: 'TO'; scope: 'tenant' }
  | { role: 'WH'; scope: 'warehouse'; unit: string }
  | { role: 'SAL'; scope: 'company'; unit: string };

const PEOPLE: readonly {
  email: string;
  name: string;
  memberships: readonly { tenant: string; seats: readonly Seat[] }[];
}[] = [
  // Tenant Owner of DEMO: TO, so MFA is mandatory (IAM-06).
  {
    email: 'owner@demo.stockwise.test',
    name: 'Dewi Owner',
    memberships: [{ tenant: 'DEMO', seats: [{ role: 'TO', scope: 'tenant' }] }],
  },
  // Tenant Owner of DEMO-2 (P0.5a DB-17: every demo tenant has an Owner).
  {
    email: 'owner2@demo.stockwise.test',
    name: 'Sari Owner',
    memberships: [{ tenant: 'DEMO-2', seats: [{ role: 'TO', scope: 'tenant' }] }],
  },
  // Member of two tenants with scoped roles: exercises the switcher and scope; MFA optional.
  {
    email: 'staff@demo.stockwise.test',
    name: 'Budi Staff',
    memberships: [
      { tenant: 'DEMO', seats: [{ role: 'WH', scope: 'warehouse', unit: 'WH-JKT' }] },
      { tenant: 'DEMO-2', seats: [{ role: 'SAL', scope: 'company', unit: 'CVCS' }] },
    ],
  },
];

/** Platform operators: three, so that a request, its approval and a bystander can be tried (R-5). */
const OPERATORS = [
  { email: 'operator1@platform.stockwise.test', name: 'Ari Operator' },
  { email: 'operator2@platform.stockwise.test', name: 'Bayu Operator' },
  { email: 'operator3@platform.stockwise.test', name: 'Citra Operator' },
] as const;

/** Organization per tenant: company → branches (HO is created with the company) → warehouses. */
const ORGS: Record<
  string,
  {
    company: { code: string; name: string };
    branches: { code: string; name: string; warehouses: { code: string; name: string }[] }[];
    businessUnits: { code: string; name: string }[];
  }
> = {
  DEMO: {
    company: { code: 'PTDN', name: 'PT Demo Nusantara' },
    businessUnits: [{ code: 'RETAIL', name: 'Retail' }],
    branches: [
      { code: 'HO', name: 'Head Office', warehouses: [{ code: 'WH-JKT', name: 'Gudang Jakarta' }] },
      {
        code: 'SBY',
        name: 'Cabang Surabaya',
        warehouses: [{ code: 'WH-SBY', name: 'Gudang Surabaya' }],
      },
    ],
  },
  'DEMO-2': {
    company: { code: 'CVCS', name: 'CV Contoh Sejahtera' },
    businessUnits: [],
    branches: [
      { code: 'HO', name: 'Head Office', warehouses: [{ code: 'WH-01', name: 'Gudang Utama' }] },
    ],
  },
};

const SEED_CONTEXT = { correlationId: 'dev-seed-run', ip: null, userAgent: null };
const seedActor = serviceActor(SERVICE_IDENTITIES.devSeed);

/** Creates the tenant's organization once; returns unit ids by code. */
async function seedOrganization(tx: Transaction<Database>, tenantCode: string) {
  const org = ORGS[tenantCode]!;
  const units = new Map<string, string>();
  const existing = await tx
    .selectFrom('tenancy.companies')
    .select('id')
    .where('code', '=', org.company.code)
    .executeTakeFirst();
  if (!existing) {
    const { companyId, headOfficeBranchId } = await createCompany(
      tx,
      seedActor,
      SEED_CONTEXT,
      org.company,
    );
    for (const bu of org.businessUnits)
      await createBusinessUnit(tx, seedActor, SEED_CONTEXT, companyId, bu);
    for (const b of org.branches) {
      const branchId =
        b.code === 'HO'
          ? headOfficeBranchId
          : await createBranch(tx, seedActor, SEED_CONTEXT, companyId, {
              code: b.code,
              name: b.name,
            });
      for (const w of b.warehouses) await createWarehouse(tx, seedActor, SEED_CONTEXT, branchId, w);
    }
  }
  for (const c of await tx.selectFrom('tenancy.companies').select(['id', 'code']).execute())
    units.set(c.code, c.id);
  for (const w of await tx.selectFrom('tenancy.warehouses').select(['id', 'code']).execute())
    units.set(w.code, w.id);
  return units;
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production')
    throw new Error('dev:seed refuses to run in production');
  const runtimeUrl = process.env.DATABASE_URL;
  const platformUrl = process.env.DATABASE_PLATFORM_URL;
  const password = process.env.SEED_PASSWORD;
  if (!runtimeUrl || !platformUrl || !password) {
    throw new Error('DATABASE_URL, DATABASE_PLATFORM_URL and SEED_PASSWORD are required');
  }
  const { DATABASE_ADMIN_URL: adminUrl, DB_OWNER_PASSWORD: ownerPassword } = process.env;
  const ownerUrl =
    process.env.DATABASE_MIGRATION_URL ??
    (adminUrl && ownerPassword ? urlForRole(adminUrl, ROLES.owner, ownerPassword) : undefined);
  if (!ownerUrl) {
    throw new Error(
      'DATABASE_MIGRATION_URL (or DATABASE_ADMIN_URL + DB_OWNER_PASSWORD) is required',
    );
  }
  const issue = checkPasswordPolicy(password);
  if (issue) throw new Error(`SEED_PASSWORD violates the password policy: ${issue}`);

  const platform = createDb(platformUrl, { applicationName: 'stockwise-seed' });
  const runtime = createDb(runtimeUrl, { applicationName: 'stockwise-seed' });
  const owner = createDb(ownerUrl, { applicationName: 'stockwise-seed' });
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
        .where('status', '=', 'PROVISIONED')
        .execute();
      tenantIds.set(t.code, id);
    }

    const hash = await hashPassword(password);
    for (const o of OPERATORS) {
      const { account } = await grantOperator(owner, seedActor, {
        email: o.email,
        displayName: o.name,
        passwordHash: hash,
        correlationId: SEED_CONTEXT.correlationId,
      });
      process.stdout.write(`seeded ${o.email}${account === 'existing' ? ' (existing)' : ''}\n`);
    }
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
          const units = await seedOrganization(tx, m.tenant);
          await tx
            .insertInto('iam.memberships')
            .values({ identity_id: identityId })
            .onConflict((oc) => oc.columns(['tenant_id', 'identity_id']).doNothing())
            .execute();
          const membership = await tx
            .selectFrom('iam.memberships')
            .select('id')
            .where('identity_id', '=', identityId)
            .executeTakeFirstOrThrow();
          const held = await tx
            .selectFrom('iam.role_assignments')
            .select('role_code')
            .where('membership_id', '=', membership.id)
            .execute();
          for (const seat of m.seats) {
            if (held.some((h) => h.role_code === seat.role)) continue;
            const scope: ScopeRef =
              seat.scope === 'tenant'
                ? { level: 'T' }
                : seat.scope === 'company'
                  ? { level: 'C', companyId: units.get(seat.unit)! }
                  : { level: 'W', warehouseId: units.get(seat.unit)! };
            await assignRole(tx, seedActor, SEED_CONTEXT, {
              membershipId: membership.id,
              role: seat.role,
              scope,
              createdBy: null,
            });
          }
        });
      }
      process.stdout.write(`seeded ${p.email}${found ? ' (existing)' : ''}\n`);
    }
  } finally {
    await platform.destroy();
    await runtime.destroy();
    await owner.destroy();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(
    `dev:seed failed: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exit(1);
});
