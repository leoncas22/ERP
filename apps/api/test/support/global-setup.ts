import { randomBytes } from 'node:crypto';
import type { TestProject } from 'vitest/node';
import type { RolePasswords } from '../../src/db/bootstrap.js';
import { createTestDatabase, type IntegrationDb } from './database.js';

export type { IntegrationDb } from './database.js';

/**
 * Integration database harness (P0.2, extended in P0.3). Runs once per `vitest run`.
 *
 * With TEST_DATABASE_URL (a superuser or CREATEROLE + CREATEDB connection to an
 * ISOLATED PostgreSQL, never a shared or production server), it creates one fresh database
 * with random per-run role passwords (database.ts), provides its connection URLs to the test
 * files and drops it afterwards.
 */

declare module 'vitest' {
  export interface ProvidedContext {
    integrationDb: IntegrationDb | null;
  }
}

export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const baseUrl = process.env.TEST_DATABASE_URL;
  if (!baseUrl) {
    project.provide('integrationDb', null);
    return () => Promise.resolve();
  }
  const passwords: RolePasswords = {
    owner: randomBytes(24).toString('hex'),
    runtime: randomBytes(24).toString('hex'),
    platform: randomBytes(24).toString('hex'),
  };
  const { db, drop } = await createTestDatabase(baseUrl, passwords);
  project.provide('integrationDb', db);
  return drop;
}
