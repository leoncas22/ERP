import type { z } from 'zod';
import { AppError, type FieldIssue } from './errors.js';

/**
 * Input validation at the HTTP adapter (08 §12.6). Schemas are Zod; failures become
 * VALIDATION_FAILED with field paths and stable codes. Rejected values are never echoed.
 */

export const VALIDATION_CODES = [
  'required',
  'invalid_type',
  'invalid_format',
  'invalid_value',
  'too_small',
  'too_big',
  'unrecognized_keys',
  'not_multiple_of',
  'invalid',
  // Password policy (NFR-SEC-04; src/iam/password.ts)
  'password_too_short',
  'password_too_long',
  'password_compromised',
  'password_contains_email',
  'password_unchanged',
  // Role assignment (P0.5a)
  'scope_not_allowed',
  // Organization management (P0.5b)
  'duplicate',
  'parent_inactive',
  'npwp_required',
  'active_children',
  'last_active_branch',
  'in_use',
  'head_office_tax_location',
  'npwp_mismatch',
  // Users and invitations (P0.5c)
  'already_member',
  'already_invited',
  // Platform administration (P0.5e)
  'mismatch',
  'unchanged',
  'unknown_account',
  'operator_address',
  'range_too_long',
] as const;
export type ValidationCode = (typeof VALIDATION_CODES)[number];

function codeOf(issue: z.core.$ZodIssue): ValidationCode {
  if (issue.code === 'invalid_type' && /received undefined/.test(issue.message)) return 'required';
  return (VALIDATION_CODES as readonly string[]).includes(issue.code)
    ? (issue.code as ValidationCode)
    : 'invalid';
}

export function toFieldIssues(error: z.ZodError): FieldIssue[] {
  return error.issues.map((issue) => ({
    field: issue.path.map(String).join('.') || '(root)',
    code: codeOf(issue),
  }));
}

/** Parses untrusted input or throws VALIDATION_FAILED. */
export function parseInput<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new AppError('VALIDATION_FAILED', { fields: toFieldIssues(result.error) });
  }
  return result.data;
}
