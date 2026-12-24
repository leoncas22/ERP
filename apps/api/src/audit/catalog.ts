import { DOCUMENT_TYPE_CODES } from '../tenancy/settings.js';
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

const I = { classification: 'INTERNAL' } as const;

/**
 * Organization units (09 §5.10, §5.12). Company identifiers are the company's own, so they are
 * INTERNAL (FR-ORG-03); identifiers of individuals (NIK) are RESTRICTED when they arrive.
 */
export const companyAuditPolicy = defineAuditPolicy({
  entityType: 'tenancy.company',
  fields: {
    ...orgUnitFields,
    legal_name: I,
    npwp: I,
    legacy_npwp: I,
    pkp: I,
    pkp_effective_date: I,
    nib: I,
    base_currency: I,
    locale: I,
    timezone: I,
    fiscal_year_start_month: I,
    bu_mandatory: I,
  },
  metadata: { reason: { classification: 'INTERNAL' } },
});

export const branchAuditPolicy = defineAuditPolicy({
  entityType: 'tenancy.branch',
  fields: {
    ...orgUnitFields,
    company_id: { classification: 'INTERNAL' },
    is_head_office: { classification: 'INTERNAL' },
    timezone_override: I,
    tax_location_id: I,
  },
  metadata: { reason: { classification: 'INTERNAL' } },
});

/** Tax Business Locations (09 §5.12). The NITKU belongs to the company: INTERNAL. */
export const taxLocationAuditPolicy = defineAuditPolicy({
  entityType: 'tenancy.tax_business_location',
  fields: { ...orgUnitFields, company_id: I, nitku: I, is_head_office: I },
  metadata: { reason: I },
});

/** Numbering settings (09 §5.12): the branch segment and one field per document type. */
export const numberingAuditPolicy = defineAuditPolicy({
  entityType: 'tenancy.numbering_settings',
  fields: {
    branch_segment: I,
    ...Object.fromEntries(DOCUMENT_TYPE_CODES.map((t) => [`prefix_${t.toLowerCase()}`, I])),
  },
  metadata: { reason: I },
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

/** Memberships (IAM-05). `reason` is the administrator's text for disabling a user. */
export const membershipAuditPolicy = defineAuditPolicy({
  entityType: 'iam.membership',
  fields: { identity_id: I, status: I },
  metadata: { reason: I, sessions_revoked: I },
});

/**
 * Invitations (FR-IAM-01/02). The token, its digest, the link and the personal message are not
 * listed, so they can never be recorded (AUD-06). The address is personal data: masked.
 */
export const invitationAuditPolicy = defineAuditPolicy({
  entityType: 'iam.invitation',
  fields: {
    email: { classification: 'RESTRICTED', restricted: 'mask' },
    status: I,
    requested_roles: I,
    expires_at: I,
  },
  metadata: { reason: I, send_no: I },
});

/** Tenant security settings (FR-IAM-06). The name avoids the credential word "mfa". */
export const securitySettingsAuditPolicy = defineAuditPolicy({
  entityType: 'tenancy.security_settings',
  fields: { second_factor_for_all: I },
});

/** A person's sign-in address, changed by the platform (Q-12). Masked like any address. */
export const identityAuditPolicy = defineAuditPolicy({
  entityType: 'iam.identity',
  fields: { email: { classification: 'RESTRICTED', restricted: 'mask' } },
  metadata: { reason: I, sessions_revoked: I },
});

/** Platform operators (PD-03). `account`: "created" or "existing". */
export const platformOperatorAuditPolicy = defineAuditPolicy({
  entityType: 'iam.platform_operator',
  fields: {
    email: { classification: 'RESTRICTED', restricted: 'mask' },
    role_code: I,
  },
  metadata: { account: I, sessions_revoked: I },
});

/** Dispatch of security notices that are not invitations (FR-IAM-03). */
export const notificationAuditPolicy = defineAuditPolicy({
  entityType: 'iam.notification',
  metadata: { kind: I, recipient_membership_id: I },
});

export const AUDIT_POLICIES = [
  tenantAuditPolicy,
  jobAuditPolicy,
  companyAuditPolicy,
  branchAuditPolicy,
  businessUnitAuditPolicy,
  warehouseAuditPolicy,
  taxLocationAuditPolicy,
  numberingAuditPolicy,
  roleAssignmentAuditPolicy,
  membershipAuditPolicy,
  invitationAuditPolicy,
  securitySettingsAuditPolicy,
  notificationAuditPolicy,
  identityAuditPolicy,
  platformOperatorAuditPolicy,
] as const;
