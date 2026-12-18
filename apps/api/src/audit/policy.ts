import {
  type Classification,
  CLASSIFICATIONS,
  isSecretFieldName,
} from '../kernel/classification.js';

/**
 * Audit allow-lists (FR-AUD-08). Each audited entity type declares every field and metadata key
 * that may appear in its audit records, with a classification. Anything not declared is
 * excluded. Policies are validated when defined, so a misclassified credential field is a
 * startup/test failure rather than a leak.
 */

export type RestrictedHandling = 'mask' | 'omit';

export interface FieldRule {
  readonly classification: Classification;
  /** RESTRICTED only: `mask` (default) keeps `••••` + last 4; `omit` keeps a "changed" marker. */
  readonly restricted?: RestrictedHandling;
}

export interface AuditPolicy {
  readonly entityType: string;
  readonly fields: Readonly<Record<string, FieldRule>>;
  readonly metadata: Readonly<Record<string, FieldRule>>;
}

export class AuditPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuditPolicyError';
  }
}

const ENTITY_TYPE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){0,3}$/;
const FIELD_NAME = /^[A-Za-z][A-Za-z0-9_]{0,62}$/;
const DEFINED = new WeakSet<AuditPolicy>();

function checkRules(entityType: string, kind: string, rules: Record<string, FieldRule>): void {
  for (const [name, rule] of Object.entries(rules)) {
    const where = `${entityType} ${kind} "${name}"`;
    if (!FIELD_NAME.test(name)) throw new AuditPolicyError(`${where}: invalid name`);
    if (!CLASSIFICATIONS.includes(rule.classification)) {
      throw new AuditPolicyError(`${where}: unknown classification`);
    }
    if (isSecretFieldName(name) && rule.classification !== 'SECRET') {
      throw new AuditPolicyError(`${where}: credential-like names must be classified SECRET`);
    }
    if (rule.restricted !== undefined && rule.classification !== 'RESTRICTED') {
      throw new AuditPolicyError(`${where}: "restricted" applies to RESTRICTED fields only`);
    }
  }
}

/** Declares and validates an entity's audit allow-list. Only defined policies are accepted. */
export function defineAuditPolicy(input: {
  entityType: string;
  fields?: Record<string, FieldRule>;
  metadata?: Record<string, FieldRule>;
}): AuditPolicy {
  if (!ENTITY_TYPE.test(input.entityType)) {
    throw new AuditPolicyError(`invalid entity type "${input.entityType}"`);
  }
  const fields = { ...(input.fields ?? {}) };
  const metadata = { ...(input.metadata ?? {}) };
  checkRules(input.entityType, 'field', fields);
  checkRules(input.entityType, 'metadata', metadata);
  const policy: AuditPolicy = Object.freeze({
    entityType: input.entityType,
    fields: Object.freeze(fields),
    metadata: Object.freeze(metadata),
  });
  DEFINED.add(policy);
  return policy;
}

export function isDefinedAuditPolicy(value: unknown): value is AuditPolicy {
  return typeof value === 'object' && value !== null && DEFINED.has(value as AuditPolicy);
}
