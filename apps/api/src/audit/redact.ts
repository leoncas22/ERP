import { containsSecretPattern, maskRestricted } from '../kernel/classification.js';
import type { AuditPolicy, FieldRule } from './policy.js';

/**
 * Pre-persistence redaction (FR-AUD-06…08). Pure functions: the writer persists only what
 * these return.
 *
 *   undeclared field / key         excluded
 *   SECRET                         value never kept; a changed field becomes `{ changed: true }`
 *   RESTRICTED (mask)              `••••` + last 4
 *   RESTRICTED (omit)              `{ changed: true }`
 *   CONFIDENTIAL, INTERNAL         value kept (scalars only)
 *   any non-scalar value           excluded (no nested snapshots)
 *   any credential-looking string  replaced by `[REDACTED]`, whatever its classification
 */

export type AuditScalar = string | number | boolean | null;

export type FieldChange = { before?: AuditScalar; after?: AuditScalar } | { changed: true };

export interface RedactionReport {
  /** Field / key names dropped because they are not in the allow-list. */
  excluded: string[];
  /** Values withheld because they are SECRET. */
  secret: string[];
  /** Values dropped because they are not scalars. */
  nonScalar: string[];
  /** Values replaced because they look like credentials. */
  patternHits: string[];
}

export const PATTERN_REDACTED = '[REDACTED]';
const MAX_STRING = 500;

const emptyReport = (): RedactionReport => ({
  excluded: [],
  secret: [],
  nonScalar: [],
  patternHits: [],
});

type Normalized = { ok: true; value: AuditScalar } | { ok: false };

function normalize(value: unknown): Normalized {
  if (value === null || value === undefined) return { ok: true, value: null };
  if (typeof value === 'string') return { ok: true, value };
  if (typeof value === 'boolean') return { ok: true, value };
  if (typeof value === 'number')
    return Number.isFinite(value) ? { ok: true, value } : { ok: false };
  if (typeof value === 'bigint') return { ok: true, value: value.toString() };
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? { ok: false } : { ok: true, value: value.toISOString() };
  }
  // Decimal-like values (decimal.js) serialize to an exact string.
  if (typeof value === 'object' && 'toFixed' in value && typeof value.toString === 'function') {
    return { ok: true, value: (value as { toString(): string }).toString() };
  }
  return { ok: false };
}

function guardPattern(name: string, value: AuditScalar, report: RedactionReport): AuditScalar {
  if (typeof value !== 'string') return value;
  if (containsSecretPattern(value)) {
    report.patternHits.push(name);
    return PATTERN_REDACTED;
  }
  return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING - 1)}…` : value;
}

function present(rule: FieldRule, value: AuditScalar): AuditScalar {
  if (rule.classification === 'RESTRICTED' && value !== null && value !== PATTERN_REDACTED) {
    return maskRestricted(value);
  }
  return value;
}

const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

/** Builds the redacted field diff from before/after snapshots of an entity. */
export function redactChanges(
  policy: AuditPolicy,
  before: Record<string, unknown> | undefined,
  after: Record<string, unknown> | undefined,
): { changes: Record<string, FieldChange>; report: RedactionReport } {
  const report = emptyReport();
  const changes: Record<string, FieldChange> = {};
  const names = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);

  for (const name of [...names].sort()) {
    const rule = own(policy.fields, name) ? policy.fields[name] : undefined;
    if (!rule) {
      report.excluded.push(name);
      continue;
    }
    const hasBefore = before !== undefined && own(before, name);
    const hasAfter = after !== undefined && own(after, name);
    const b = hasBefore ? normalize(before[name]) : undefined;
    const a = hasAfter ? normalize(after[name]) : undefined;
    if ((b && !b.ok) || (a && !a.ok)) {
      report.nonScalar.push(name);
      continue;
    }
    const bv = b?.ok ? b.value : undefined;
    const av = a?.ok ? a.value : undefined;
    if (hasBefore && hasAfter && bv === av) continue; // unchanged

    if (rule.classification === 'SECRET') {
      report.secret.push(name);
      changes[name] = { changed: true };
      continue;
    }
    if (rule.classification === 'RESTRICTED' && rule.restricted === 'omit') {
      changes[name] = { changed: true };
      continue;
    }
    const entry: { before?: AuditScalar; after?: AuditScalar } = {};
    if (hasBefore) entry.before = present(rule, guardPattern(name, bv ?? null, report));
    if (hasAfter) entry.after = present(rule, guardPattern(name, av ?? null, report));
    changes[name] = entry;
  }
  return { changes, report };
}

/** Builds redacted metadata (context facts about the action, e.g. a reason code). */
export function redactMetadata(
  policy: AuditPolicy,
  metadata: Record<string, unknown> | undefined,
): { metadata: Record<string, AuditScalar>; report: RedactionReport } {
  const report = emptyReport();
  const out: Record<string, AuditScalar> = {};
  for (const name of Object.keys(metadata ?? {}).sort()) {
    const rule = own(policy.metadata, name) ? policy.metadata[name] : undefined;
    if (!rule) {
      report.excluded.push(name);
      continue;
    }
    if (rule.classification === 'SECRET') {
      report.secret.push(name);
      continue;
    }
    if (rule.classification === 'RESTRICTED' && rule.restricted === 'omit') continue;
    const n = normalize(metadata?.[name]);
    if (!n.ok) {
      report.nonScalar.push(name);
      continue;
    }
    out[name] = present(rule, guardPattern(name, n.value, report));
  }
  return { metadata: out, report };
}

export function mergeReports(...reports: RedactionReport[]): RedactionReport {
  return {
    excluded: reports.flatMap((r) => r.excluded),
    secret: reports.flatMap((r) => r.secret),
    nonScalar: reports.flatMap((r) => r.nonScalar),
    patternHits: reports.flatMap((r) => r.patternHits),
  };
}
