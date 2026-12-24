import type { ColumnType, Generated } from 'kysely';

/**
 * Kysely table types for the P0.2–P0.4 slices (docs/09-database-design.md §5).
 * Keys are schema-qualified because every module owns its own PostgreSQL schema (08 §4.1).
 */

export type TenantStatus = 'PROVISIONED' | 'ACTIVE' | 'SUSPENDED';
export type LanguageCode = 'en' | 'id';

export interface TenantsTable {
  id: Generated<string>;
  code: string;
  name: string;
  status: Generated<TenantStatus>;
  default_language: Generated<LanguageCode>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export type IdempotencyStatus = 'IN_PROGRESS' | 'COMPLETED';

export interface IdempotencyRecordsTable {
  tenant_id: string;
  id: Generated<string>;
  actor_id: string;
  idempotency_key: string;
  request_fingerprint: string;
  status: Generated<IdempotencyStatus>;
  response_status: number | null;
  /** jsonb: written as a JSON string, read back as parsed JSON. */
  response_body: ColumnType<unknown, string | null, string | null>;
  created_at: Generated<Date>;
  completed_at: Date | null;
}

export type AuditActorType = 'user' | 'service';

/** Append-only (0004). Never updated or deleted; `changes`/`metadata` are redacted JSON. */
export interface AuditEventsTable {
  tenant_id: Generated<string>;
  id: Generated<string>;
  occurred_at: Generated<Date>;
  company_id: string | null;
  actor_type: AuditActorType;
  actor_id: string;
  on_behalf_of: string | null;
  support_session_id: string | null;
  action: string;
  target_type: string;
  target_id: string | null;
  correlation_id: string;
  ip: string | null;
  user_agent: string | null;
  changes: ColumnType<unknown, string, never>;
  metadata: ColumnType<unknown, string, never>;
}

// ---- IAM (0005; 09 §5.6–5.9) -------------------------------------------------------------

export type IdentityStatus = 'ACTIVE' | 'DISABLED';
export type MembershipStatus = 'ACTIVE' | 'DISABLED';
export type SessionAuthState =
  'MFA_PENDING' | 'MFA_ENROLLMENT_REQUIRED' | 'MFA_REENROLLMENT_REQUIRED' | 'AUTHENTICATED';

export interface IdentitiesTable {
  id: Generated<string>;
  email: string;
  display_name: string;
  password_hash: string;
  password_changed_at: Generated<Date>;
  status: Generated<IdentityStatus>;
  preferred_language: Generated<LanguageCode>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface MembershipsTable {
  tenant_id: Generated<string>;
  id: Generated<string>;
  identity_id: string;
  status: Generated<MembershipStatus>;
  version: Generated<number>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SessionsTable {
  id: Generated<string>;
  identity_id: string;
  access_token_hash: Buffer;
  access_expires_at: Date;
  refresh_token_hash: Buffer;
  refresh_expires_at: Date;
  absolute_expires_at: Date;
  auth_state: SessionAuthState;
  mfa_verified_at: Date | null;
  active_tenant_id: string | null;
  ip: string | null;
  user_agent: string | null;
  created_at: Generated<Date>;
  rotated_at: Generated<Date>;
  revoked_at: Date | null;
  revoked_reason: string | null;
}

export interface RotatedRefreshTokensTable {
  token_hash: Buffer;
  session_id: string;
  rotated_at: Generated<Date>;
}

export type TotpFactorStatus = 'PENDING' | 'ACTIVE';

export interface TotpFactorsTable {
  id: Generated<string>;
  identity_id: string;
  status: TotpFactorStatus;
  key_id: string;
  secret_encrypted: Buffer;
  /** bigint: node-postgres returns it as a string. */
  last_used_step: ColumnType<string | null, number | null, number | null>;
  created_at: Generated<Date>;
  confirmed_at: Date | null;
}

export interface RecoveryCodesTable {
  id: Generated<string>;
  identity_id: string;
  salt: Buffer;
  code_hash: Buffer;
  created_at: Generated<Date>;
  used_at: Date | null;
}

export type SecurityActorType = 'user' | 'anonymous' | 'service';

/** Append-only (0005). The runtime role can only INSERT. */
export interface SecurityEventsTable {
  id: string;
  occurred_at: Generated<Date>;
  actor_type: SecurityActorType;
  actor_id: string | null;
  action: string;
  outcome: 'success' | 'failure';
  target_type: string;
  target_id: string | null;
  context_tenant_id: string | null;
  correlation_id: string;
  ip: string | null;
  user_agent: string | null;
  metadata: ColumnType<unknown, string, never>;
}

/** Append-only (0010). Written by the platform; `changes`/`metadata` are redacted JSON. */
export interface PlatformEventsTable {
  id: string;
  occurred_at: Generated<Date>;
  actor_type: AuditActorType;
  actor_id: string;
  action: string;
  target_type: string;
  target_id: string | null;
  context_tenant_id: string | null;
  correlation_id: string;
  ip: string | null;
  user_agent: string | null;
  changes: ColumnType<unknown, string, never>;
  metadata: ColumnType<unknown, string, never>;
}

export type PlatformRoleCode = 'PSA';

/** Platform operators (0010). Only the owner role can add rows. */
export interface PlatformRoleAssignmentsTable {
  id: Generated<string>;
  identity_id: string;
  role_code: PlatformRoleCode;
  created_at: Generated<Date>;
}

/** Written once per change (0010); the previous address gets notices for 30 days. */
export interface EmailChangesTable {
  id: Generated<string>;
  identity_id: string;
  previous_email: string;
  new_email: string;
  changed_by: string;
  changed_at: Generated<Date>;
}

export type OrgUnitStatus = 'ACTIVE' | 'INACTIVE';

interface OrgUnitColumns {
  tenant_id: Generated<string>;
  id: Generated<string>;
  code: string;
  name: string;
  status: Generated<OrgUnitStatus>;
  address: ColumnType<string | null, string | null | undefined, string | null>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

type Nullable<T> = ColumnType<T | null, T | null | undefined, T | null>;

export type SupportedTimezone = 'Asia/Jakarta' | 'Asia/Makassar' | 'Asia/Jayapura';
export type CompanyLocale = 'id-ID' | 'en-US';

/** Company with its settings (09 §5.10, §5.12). Identifiers are stored digits-only. */
export interface CompaniesTable extends OrgUnitColumns {
  legal_name: Nullable<string>;
  npwp: Nullable<string>;
  legacy_npwp: Nullable<string>;
  pkp: Generated<boolean>;
  /** `date`: read back as `YYYY-MM-DD` (src/db.ts). */
  pkp_effective_date: Nullable<string>;
  nib: Nullable<string>;
  base_currency: Generated<string>;
  locale: Generated<CompanyLocale>;
  timezone: Generated<SupportedTimezone>;
  fiscal_year_start_month: Generated<number>;
  bu_mandatory: Generated<boolean>;
  first_posted_at: ColumnType<Date | null, never, never>;
  version: Generated<number>;
}

export interface BranchesTable extends OrgUnitColumns {
  company_id: string;
  is_head_office: Generated<boolean>;
  timezone_override: Nullable<SupportedTimezone>;
  tax_location_id: Nullable<string>;
  version: Generated<number>;
}

export interface BusinessUnitsTable extends OrgUnitColumns {
  company_id: string;
  version: Generated<number>;
}

export interface WarehousesTable extends OrgUnitColumns {
  company_id: string;
  branch_id: string;
  sellable: Generated<boolean>;
  version: Generated<number>;
}

export interface TaxBusinessLocationsTable extends OrgUnitColumns {
  company_id: string;
  nitku: string;
  is_head_office: Generated<boolean>;
  version: Generated<number>;
}

export interface NumberingSettingsTable {
  tenant_id: Generated<string>;
  company_id: string;
  branch_segment: Generated<boolean>;
  version: Generated<number>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface DocumentPrefixesTable {
  tenant_id: Generated<string>;
  company_id: string;
  document_type: string;
  prefix: string;
  updated_at: Generated<Date>;
}

export type RoleCode = 'TO' | 'TA' | 'CM' | 'PUR' | 'WH' | 'SAL' | 'FIN' | 'AUD' | 'AUDX';
export type ScopeLevelCode = 'T' | 'C' | 'B' | 'W';

export interface RoleAssignmentsTable {
  tenant_id: Generated<string>;
  id: Generated<string>;
  membership_id: string;
  role_code: RoleCode;
  scope_level: ScopeLevelCode;
  company_id: string | null;
  branch_id: string | null;
  warehouse_id: string | null;
  created_at: Generated<Date>;
  created_by: string | null;
}

export interface PasswordResetTokensTable {
  id: Generated<string>;
  /** The address as it was asked for; it may have no account. */
  email: string;
  /** Null until the worker has found the account and sends the link. */
  identity_id: Nullable<string>;
  /** SHA-256 of the token in the email; null before sending and after use. */
  token_digest: Nullable<Buffer>;
  created_at: Generated<Date>;
  expires_at: Date;
  used_at: Nullable<Date>;
}

/** EXPIRED is derived: an INVITED row past `expires_at` (0008). */
export type InvitationStatus = 'INVITED' | 'ACCEPTED' | 'REVOKED';

export interface InvitationsTable {
  tenant_id: Generated<string>;
  id: Generated<string>;
  email: string;
  message: Nullable<string>;
  /** Suggested on the accept screen; set for the first Owner only. */
  invitee_name: Nullable<string>;
  status: Generated<InvitationStatus>;
  /** SHA-256 of the token in the latest email; null until that email is being sent. */
  token_digest: Nullable<Buffer>;
  expires_at: Date;
  send_no: Generated<number>;
  last_sent_at: Nullable<Date>;
  invited_by: string;
  accepted_by: Nullable<string>;
  accepted_at: Nullable<Date>;
  version: Generated<number>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface InvitationRolesTable {
  tenant_id: Generated<string>;
  id: Generated<string>;
  invitation_id: string;
  role_code: RoleCode;
  scope_level: ScopeLevelCode;
  company_id: Nullable<string>;
  branch_id: Nullable<string>;
  warehouse_id: Nullable<string>;
}

/** One row per tenant, created on first use; no row means the defaults. */
export interface TenantSecuritySettingsTable {
  tenant_id: Generated<string>;
  mfa_required_all: Generated<boolean>;
  version: Generated<number>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface Database {
  'tenancy.tenants': TenantsTable;
  'kernel.idempotency_records': IdempotencyRecordsTable;
  'audit.audit_events': AuditEventsTable;
  'iam.identities': IdentitiesTable;
  'iam.memberships': MembershipsTable;
  'iam.sessions': SessionsTable;
  'iam.rotated_refresh_tokens': RotatedRefreshTokensTable;
  'iam.totp_factors': TotpFactorsTable;
  'iam.recovery_codes': RecoveryCodesTable;
  'audit.security_events': SecurityEventsTable;
  'audit.platform_events': PlatformEventsTable;
  'iam.platform_role_assignments': PlatformRoleAssignmentsTable;
  'iam.email_changes': EmailChangesTable;
  'tenancy.companies': CompaniesTable;
  'tenancy.branches': BranchesTable;
  'tenancy.business_units': BusinessUnitsTable;
  'tenancy.warehouses': WarehousesTable;
  'tenancy.tax_business_locations': TaxBusinessLocationsTable;
  'tenancy.numbering_settings': NumberingSettingsTable;
  'tenancy.document_prefixes': DocumentPrefixesTable;
  'iam.role_assignments': RoleAssignmentsTable;
  'iam.password_reset_tokens': PasswordResetTokensTable;
  'iam.invitations': InvitationsTable;
  'iam.invitation_roles': InvitationRolesTable;
  'tenancy.tenant_security_settings': TenantSecuritySettingsTable;
}
