import { defineAuditPolicy } from './policy.js';

/**
 * Audit policy catalog (09 §10). One entry per audited entity type; a field that is not listed
 * here is never written to an audit record. New entities add their policy in their own phase.
 */

/** Tenant registry (09 §5.1). Every column is INTERNAL; no credential lives on this table. */
export const tenantAuditPolicy = defineAuditPolicy({
  entityType: 'tenancy.tenant',
  fields: {
    code: { classification: 'INTERNAL' },
    name: { classification: 'INTERNAL' },
    status: { classification: 'INTERNAL' },
    default_language: { classification: 'INTERNAL' },
  },
  metadata: {
    reason: { classification: 'INTERNAL' },
  },
});

/** Background job outcomes recorded by the job runtime (SY-04). Payloads are never recorded. */
export const jobAuditPolicy = defineAuditPolicy({
  entityType: 'kernel.job',
  metadata: {
    job_name: { classification: 'INTERNAL' },
    job_id: { classification: 'INTERNAL' },
    attempt: { classification: 'INTERNAL' },
  },
});

const orgUnitFields = {
  code: { classification: 'INTERNAL' },
  name: { classification: 'INTERNAL' },
  status: { classification: 'INTERNAL' },
  address: { classification: 'INTERNAL' },
} as const;

/** Organization units (09 §5.10, P0.5a). Company identifiers arrive with P0.5b. */
export const companyAuditPolicy = defineAuditPolicy({
  entityType: 'tenancy.company',
  fields: { ...orgUnitFields },
  metadata: { reason: { classification: 'INTERNAL' } },
});

export const branchAuditPolicy = defineAuditPolicy({
  entityType: 'tenancy.branch',
  fields: {
    ...orgUnitFields,
    company_id: { classification: 'INTERNAL' },
    is_head_office: { classification: 'INTERNAL' },
  },
  metadata: { reason: { classification: 'INTERNAL' } },
});

export const businessUnitAuditPolicy = defineAuditPolicy({
  entityType: 'tenancy.business_unit',
  fields: { ...orgUnitFields, company_id: { classification: 'INTERNAL' } },
  metadata: { reason: { classification: 'INTERNAL' } },
});

export const warehouseAuditPolicy = defineAuditPolicy({
  entityType: 'tenancy.warehouse',
  fields: {
    ...orgUnitFields,
    company_id: { classification: 'INTERNAL' },
    branch_id: { classification: 'INTERNAL' },
    sellable: { classification: 'INTERNAL' },
  },
  metadata: { reason: { classification: 'INTERNAL' } },
});

/** Role assignments (09 §5.11, P0.5a). The migration 0006 backfill writes the same shape. */
export const roleAssignmentAuditPolicy = defineAuditPolicy({
  entityType: 'iam.role_assignment',
  fields: {
    membership_id: { classification: 'INTERNAL' },
    role_code: { classification: 'INTERNAL' },
    scope_level: { classification: 'INTERNAL' },
    company_id: { classification: 'INTERNAL' },
    branch_id: { classification: 'INTERNAL' },
    warehouse_id: { classification: 'INTERNAL' },
  },
  metadata: { reason: { classification: 'INTERNAL' } },
});

export const AUDIT_POLICIES = [
  tenantAuditPolicy,
  jobAuditPolicy,
  companyAuditPolicy,
  branchAuditPolicy,
  businessUnitAuditPolicy,
  warehouseAuditPolicy,
  roleAssignmentAuditPolicy,
] as const;
