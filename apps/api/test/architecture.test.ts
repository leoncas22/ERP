import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * L-7 / 09 DB-10 (decided 2026-12-22, Q-11): the global `iam` tables have no row-level policy,
 * so only the IAM module may query them. The schema types and the development seed are the
 * declared exceptions.
 */

const SRC = fileURLToPath(new URL('../src', import.meta.url));
const GLOBAL_IAM_TABLES = [
  'iam.identities',
  'iam.sessions',
  'iam.rotated_refresh_tokens',
  'iam.totp_factors',
  'iam.recovery_codes',
  'iam.password_reset_tokens',
  'iam.rate_limits',
  'iam.platform_role_assignments',
  'iam.email_changes',
];
const ALLOWED = [/^iam\//, /^db\/schema\.ts$/, /^dev\/seed\.ts$/];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : path.endsWith('.ts') ? [path] : [];
  });
}

describe('module boundaries', () => {
  it('only the IAM module queries the global iam tables (L-7)', () => {
    const offenders: string[] = [];
    for (const file of files(SRC)) {
      const rel = relative(SRC, file).replaceAll('\\', '/');
      if (ALLOWED.some((re) => re.test(rel))) continue;
      const text = readFileSync(file, 'utf8');
      for (const table of GLOBAL_IAM_TABLES) {
        if (text.includes(`'${table}'`) || text.includes(`${table} `))
          offenders.push(`${rel}: ${table}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('the check itself sees the IAM module (guards against a broken file walk)', () => {
    const iam = files(SRC).filter((f) => relative(SRC, f).replaceAll('\\', '/').startsWith('iam/'));
    expect(iam.some((f) => readFileSync(f, 'utf8').includes("'iam.sessions'"))).toBe(true);
  });
});
