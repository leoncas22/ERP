/**
 * Indonesian identity fields (FR-L10N-06…09; PRD §12.6).
 *
 * The format rules are configuration (L10N-06): they follow DJP's Coretax-era publications
 * (16-digit NPWP, 22-digit NITKU) and OSS (13-digit NIB), and must be re-verified against the
 * current publications before release. The database only checks "digits, bounded length", so
 * a change of length is a change to this table, not a migration.
 *
 * Operational codes (company, branch, warehouse, tax-location codes) never pass through here:
 * they are not tax identifiers and are never derived from or checked against them (L10N-09).
 */

export type IdentifierKind = 'npwp' | 'legacyNpwp' | 'nitku' | 'nib';

export interface IdentifierRule {
  /** Exact number of digits after normalization. */
  readonly digits: number;
}

export const IDENTIFIER_RULES: Readonly<Record<IdentifierKind, IdentifierRule>> = {
  npwp: { digits: 16 },
  legacyNpwp: { digits: 15 },
  nitku: { digits: 22 },
  nib: { digits: 13 },
};

/**
 * FR-L10N-07: a NITKU embeds its taxpayer's NPWP as its leading digits. Configurable: the
 * number of leading digits compared (the NPWP length under the current rules).
 */
export const NITKU_NPWP_PREFIX_DIGITS = IDENTIFIER_RULES.npwp.digits;

/** Separators people type or paste: spaces, dots, dashes, slashes. Anything else is kept. */
const SEPARATORS = /[\s.\-/]/g;

/** Digits-only normalization (FR-L10N-06). Returns null for an empty value. */
export function normalizeIdentifier(raw: string): string | null {
  const v = raw.replace(SEPARATORS, '');
  return v === '' ? null : v;
}

/** Whether a normalized value satisfies its rule (digits only, exact length). */
export function isValidIdentifier(kind: IdentifierKind, normalized: string): boolean {
  return /^[0-9]+$/.test(normalized) && normalized.length === IDENTIFIER_RULES[kind].digits;
}

/** FR-L10N-07: the NITKU belongs to the taxpayer with this NPWP. */
export function nitkuMatchesNpwp(nitku: string, npwp: string): boolean {
  return nitku.slice(0, NITKU_NPWP_PREFIX_DIGITS) === npwp;
}
