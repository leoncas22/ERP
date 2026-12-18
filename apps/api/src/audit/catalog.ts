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

export const AUDIT_POLICIES = [tenantAuditPolicy, jobAuditPolicy] as const;
