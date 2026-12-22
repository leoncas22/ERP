import { inject } from 'vitest';
import type { IntegrationDb } from './global-setup.js';

/** The integration database, or null when TEST_DATABASE_URL is not set (suites skip). */
export function integrationDb(): IntegrationDb | null {
  const db = inject('integrationDb');
  if (!db && process.env.REQUIRE_DB_TESTS === '1') {
    throw new Error('TEST_DATABASE_URL must be set when REQUIRE_DB_TESTS=1');
  }
  return db;
}

export interface PgFailure {
  code: string | undefined;
  message: string;
}

/** Awaits a promise that must reject with a PostgreSQL error; returns its code and message. */
export async function pgFailure(promise: Promise<unknown>): Promise<PgFailure> {
  try {
    await promise;
  } catch (error) {
    const e = error as { code?: unknown; message?: unknown };
    return {
      code: typeof e.code === 'string' ? e.code : undefined,
      message: typeof e.message === 'string' ? e.message : String(error),
    };
  }
  throw new Error('Expected the database operation to fail, but it succeeded');
}

/** SQLSTATEs used in assertions (PostgreSQL appendix A). */
export const SQLSTATE = {
  insufficientPrivilege: '42501',
  foreignKeyViolation: '23503',
  invalidTextRepresentation: '22P02',
  checkViolation: '23514',
  uniqueViolation: '23505',
} as const;
