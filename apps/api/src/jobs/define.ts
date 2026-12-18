import type { Transaction } from 'kysely';
import { z } from 'zod';
import type { Database } from '../db/schema.js';
import { type Actor, CORRELATION_ID } from '../kernel/identity.js';
import type { Logger } from '../kernel/logging.js';

/**
 * Job definitions (ADR-005, SY-04).
 *
 * A TENANT job runs inside a tenant transaction re-established by the worker from the job
 * envelope; its handler receives that transaction and the service actor to audit under.
 * A SYSTEM job touches no tenant data (operations, maintenance).
 *
 * Payloads are envelopes: identifiers and a small, schema-validated `data` object. The queue
 * tables are not tenant-isolated, so business data, personal data and secrets never go in a
 * payload; the handler loads what it needs inside the tenant transaction.
 */

export const JOB_NAME = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
export const DEFAULT_MAX_ATTEMPTS = 5;

const correlationId = z.string().regex(CORRELATION_ID);

export const TenantEnvelope = z
  .object({
    v: z.literal(1),
    tenantId: z.uuid(),
    companyId: z.uuid().optional(),
    initiatingActorId: z.uuid().optional(),
    correlationId,
    data: z.unknown(),
  })
  .strict();
export type TenantEnvelope = z.infer<typeof TenantEnvelope>;

export const SystemEnvelope = z
  .object({ v: z.literal(1), correlationId, data: z.unknown() })
  .strict();
export type SystemEnvelope = z.infer<typeof SystemEnvelope>;

export interface JobInfo {
  id: string;
  name: string;
  attempt: number;
  maxAttempts: number;
}

export interface SystemJobContext {
  correlationId: string;
  actor: Actor;
  logger: Logger;
  job: JobInfo;
}

export interface TenantJobContext extends SystemJobContext {
  tx: Transaction<Database>;
  tenantId: string;
  companyId?: string;
}

interface JobDefinitionBase<S extends z.ZodType> {
  readonly name: string;
  readonly data: S;
  readonly maxAttempts: number;
}

export interface TenantJobDefinition<S extends z.ZodType = z.ZodType> extends JobDefinitionBase<S> {
  readonly scope: 'tenant';
  run(ctx: TenantJobContext, data: z.output<S>): Promise<void>;
}

export interface SystemJobDefinition<S extends z.ZodType = z.ZodType> extends JobDefinitionBase<S> {
  readonly scope: 'system';
  run(ctx: SystemJobContext, data: z.output<S>): Promise<void>;
}

export type JobDefinition = TenantJobDefinition | SystemJobDefinition;

export class JobDefinitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'JobDefinitionError';
  }
}

function checkBase(name: string, maxAttempts: number): void {
  if (!JOB_NAME.test(name)) throw new JobDefinitionError(`invalid job name "${name}"`);
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 25) {
    throw new JobDefinitionError(`${name}: maxAttempts must be an integer from 1 to 25`);
  }
}

export function defineTenantJob<S extends z.ZodType>(def: {
  name: string;
  data: S;
  maxAttempts?: number;
  run: (ctx: TenantJobContext, data: z.output<S>) => Promise<void>;
}): TenantJobDefinition<S> {
  const maxAttempts = def.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  checkBase(def.name, maxAttempts);
  return Object.freeze({
    scope: 'tenant',
    name: def.name,
    data: def.data,
    maxAttempts,
    run: def.run,
  });
}

export function defineSystemJob<S extends z.ZodType>(def: {
  name: string;
  data: S;
  maxAttempts?: number;
  run: (ctx: SystemJobContext, data: z.output<S>) => Promise<void>;
}): SystemJobDefinition<S> {
  const maxAttempts = def.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  checkBase(def.name, maxAttempts);
  return Object.freeze({
    scope: 'system',
    name: def.name,
    data: def.data,
    maxAttempts,
    run: def.run,
  });
}
