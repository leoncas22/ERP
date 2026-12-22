import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireSession } from '../iam/routes.js';
import { parseInput } from '../kernel/validation.js';
import {
  createBranchCommand,
  createBusinessUnitCommand,
  createCompanyCommand,
  createTaxLocation,
  createWarehouseCommand,
  deactivate,
  reactivate,
  updateBranch,
  updateBusinessUnit,
  updateCompany,
  updateNumbering,
  updateSettings,
  updateTaxLocation,
  updateWarehouse,
} from './management.js';
import { ORG_RESOURCES, uuidString } from './org-routes.js';
import { command, type OrgRouteDeps, pathId } from './route-support.js';
import {
  COMPANY_LOCALES,
  DOCUMENT_TYPE_CODES,
  PREFIX_FORMAT,
  SUPPORTED_TIMEZONES,
} from './settings.js';

/**
 * Organization management commands (P0.5b; 10 §4; FR-ORG-02/03). Conventions (API-03):
 * create commands need `Idempotency-Key`; updates are PATCH with only the changed fields plus
 * `version`; status changes are `POST …/{id}/deactivate` and `…/reactivate` with `version`.
 * Every command needs `tenant.org.manage` (numbering: `tenant.numbering.manage`).
 */

const code = z.string().regex(/^[A-Z0-9-]{2,20}$/, 'invalid_format');
const name = z.string().trim().min(1).max(120);
const address = z.string().trim().max(500).nullable();
const version = z.number().int().min(1);
const timezone = z.enum(SUPPORTED_TIMEZONES as [string, ...string[]]);
/** Identifiers arrive as typed or pasted; separators are stripped by the service. */
const identifierText = z.string().max(64);
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'invalid_format')
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v);
  }, 'invalid_value');

const NewCompany = z.object({ code, name, address: address.optional() }).strict();
const NewChild = z
  .object({ companyId: uuidString, code, name, address: address.optional() })
  .strict();
const NewBranch = NewChild.extend({
  timezoneOverride: timezone.nullable().optional(),
  taxLocationId: uuidString.nullable().optional(),
}).strict();
const NewWarehouse = z
  .object({
    branchId: uuidString,
    code,
    name,
    address: address.optional(),
    sellable: z.boolean().optional(),
  })
  .strict();
const NewTaxLocation = NewChild.extend({
  nitku: identifierText,
  isHeadOffice: z.boolean().optional(),
}).strict();

const UnitPatch = z
  .object({ version, code: code.optional(), name: name.optional(), address: address.optional() })
  .strict();
const BranchPatch = UnitPatch.extend({
  timezoneOverride: timezone.nullable().optional(),
  taxLocationId: uuidString.nullable().optional(),
}).strict();
const WarehousePatch = UnitPatch.extend({ sellable: z.boolean().optional() }).strict();
const TaxLocationPatch = UnitPatch.extend({ nitku: identifierText.optional() }).strict();
const StatusCommand = z.object({ version }).strict();

const SettingsPatch = z
  .object({
    version,
    legalName: z.string().trim().max(200).nullable().optional(),
    npwp: identifierText.nullable().optional(),
    legacyNpwp: identifierText.nullable().optional(),
    pkp: z.boolean().optional(),
    pkpEffectiveDate: isoDate.nullable().optional(),
    nib: identifierText.nullable().optional(),
    baseCurrency: z
      .string()
      .regex(/^[A-Z]{3}$/, 'invalid_format')
      .optional(),
    locale: z.enum(COMPANY_LOCALES as [string, ...string[]]).optional(),
    timezone: timezone.optional(),
    fiscalYearStartMonth: z.number().int().min(1).max(12).optional(),
    buMandatory: z.boolean().optional(),
  })
  .strict();

const NumberingPatch = z
  .object({
    version,
    branchSegment: z.boolean().optional(),
    prefixes: z
      .partialRecord(
        z.enum(DOCUMENT_TYPE_CODES as [string, ...string[]]),
        z.string().regex(PREFIX_FORMAT, 'invalid_format'),
      )
      .optional(),
  })
  .strict();

/** Drops keys whose value is undefined (exactOptionalPropertyTypes). */
function defined<T extends object>(o: T): { [K in keyof T]: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as {
    [K in keyof T]: Exclude<T[K], undefined>;
  };
}
const lower = (id: string) => id.toLowerCase();

function numberingInput(
  body: z.output<typeof NumberingPatch>,
): Parameters<typeof updateNumbering>[3] {
  return {
    version: body.version,
    ...(body.branchSegment === undefined ? {} : { branchSegment: body.branchSegment }),
    ...(body.prefixes ? { prefixes: body.prefixes } : {}),
  };
}

/**
 * Organization management commands (10 §4). Every route checks the session before it parses
 * the body, so an anonymous request learns nothing from validation errors (401 first).
 */
export function orgAdminRoutes(app: FastifyInstance, deps: OrgRouteDeps) {
  void app.register((child, _opts, next) => {
    child.addHook('preHandler', (req, _reply, done) => {
      try {
        requireSession(req);
        done();
      } catch (error) {
        done(error as Error);
      }
    });
    writeRoutes(child, deps);
    next();
  });
}

function writeRoutes(app: FastifyInstance, deps: OrgRouteDeps) {
  const create = { idempotent: true, status: 201 };
  const update = { idempotent: false, status: 200 };

  app.post('/org/companies', (req, reply) => {
    const body = parseInput(NewCompany, req.body);
    return command(deps, req, reply, create, (tx, caller) =>
      createCompanyCommand(tx, caller, defined(body)),
    );
  });
  app.post('/org/branches', (req, reply) => {
    const body = parseInput(NewBranch, req.body);
    return command(deps, req, reply, create, (tx, caller) =>
      createBranchCommand(tx, caller, {
        ...defined(body),
        companyId: lower(body.companyId),
        ...(body.taxLocationId ? { taxLocationId: lower(body.taxLocationId) } : {}),
      } as Parameters<typeof createBranchCommand>[2]),
    );
  });
  app.post('/org/business-units', (req, reply) => {
    const body = parseInput(NewChild, req.body);
    return command(deps, req, reply, create, (tx, caller) =>
      createBusinessUnitCommand(tx, caller, { ...defined(body), companyId: lower(body.companyId) }),
    );
  });
  app.post('/org/warehouses', (req, reply) => {
    const body = parseInput(NewWarehouse, req.body);
    return command(deps, req, reply, create, (tx, caller) =>
      createWarehouseCommand(tx, caller, { ...defined(body), branchId: lower(body.branchId) }),
    );
  });
  app.post('/org/tax-locations', (req, reply) => {
    const body = parseInput(NewTaxLocation, req.body);
    return command(deps, req, reply, create, (tx, caller) =>
      createTaxLocation(tx, caller, { ...defined(body), companyId: lower(body.companyId) }),
    );
  });

  app.patch('/org/companies/:id', (req, reply) => {
    const id = pathId(req);
    const body = parseInput(UnitPatch, req.body);
    return command(deps, req, reply, update, (tx, caller) =>
      updateCompany(tx, caller, id, defined(body)),
    );
  });
  app.patch('/org/branches/:id', (req, reply) => {
    const id = pathId(req);
    const body = parseInput(BranchPatch, req.body);
    return command(deps, req, reply, update, (tx, caller) =>
      updateBranch(tx, caller, id, {
        ...defined(body),
        ...(body.taxLocationId ? { taxLocationId: lower(body.taxLocationId) } : {}),
      } as Parameters<typeof updateBranch>[3]),
    );
  });
  app.patch('/org/business-units/:id', (req, reply) => {
    const id = pathId(req);
    const body = parseInput(UnitPatch, req.body);
    return command(deps, req, reply, update, (tx, caller) =>
      updateBusinessUnit(tx, caller, id, defined(body)),
    );
  });
  app.patch('/org/warehouses/:id', (req, reply) => {
    const id = pathId(req);
    const body = parseInput(WarehousePatch, req.body);
    return command(deps, req, reply, update, (tx, caller) =>
      updateWarehouse(tx, caller, id, defined(body)),
    );
  });
  app.patch('/org/tax-locations/:id', (req, reply) => {
    const id = pathId(req);
    const body = parseInput(TaxLocationPatch, req.body);
    return command(deps, req, reply, update, (tx, caller) =>
      updateTaxLocation(tx, caller, id, defined(body)),
    );
  });

  for (const [path, kind] of ORG_RESOURCES) {
    app.post(`/org/${path}/:id/deactivate`, (req, reply) => {
      const id = pathId(req);
      const { version: v } = parseInput(StatusCommand, req.body);
      return command(deps, req, reply, update, (tx, caller) => deactivate(tx, caller, kind, id, v));
    });
    app.post(`/org/${path}/:id/reactivate`, (req, reply) => {
      const id = pathId(req);
      const { version: v } = parseInput(StatusCommand, req.body);
      return command(deps, req, reply, update, (tx, caller) => reactivate(tx, caller, kind, id, v));
    });
  }

  app.patch('/org/companies/:id/settings', (req, reply) => {
    const id = pathId(req);
    const body = parseInput(SettingsPatch, req.body);
    return command(deps, req, reply, update, (tx, caller) =>
      updateSettings(
        tx,
        caller,
        id,
        defined(body) as Parameters<typeof updateSettings>[3],
        new Date(),
      ),
    );
  });
  app.patch('/org/companies/:id/numbering', (req, reply) => {
    const id = pathId(req);
    const body = parseInput(NumberingPatch, req.body);
    return command(deps, req, reply, update, (tx, caller) =>
      updateNumbering(tx, caller, id, numberingInput(body)),
    );
  });
}
