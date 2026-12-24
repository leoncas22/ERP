import type { Transaction } from 'kysely';
import { z } from 'zod';
import type { Database } from '../db/schema.js';
import { type Actor, CORRELATION_ID } from '../kernel/identity.js';
import type { Logger } from '../kernel/logging.js';
import type { MailTransport } from '../notifications/mail.js';

/**
 * Job definitions (ADR-005, SY-04).
 *
 * A TENANT job runs inside a tenant transaction re-established by the worker from the job
 * envelope; its handler receives that transaction and the service actor to audit under.
 * A SYSTEM job touches no tenant data (operations, maintenance, email about a global account).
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

interface TenantJobBase {
  /**
   * 05 SY-05: in a suspended tenant only exports, notifications and expiry jobs run. Every
   * other tenant job is refused by the runtime and retried, in case the tenant returns.
   */
  readonly runsWhenSuspended?: boolean;
}

interface JobDefinitionBase<S extends z.ZodType> {
  readonly name: string;
  readonly data: S;
  readonly maxAttempts: number;
}

export interface TenantJobDefinition<S extends z.ZodType = z.ZodType>
  extends JobDefinitionBase<S>, TenantJobBase {
  readonly scope: 'tenant';
  run(ctx: TenantJobContext, data: z.output<S>): Promise<void>;
}

export interface SystemJobDefinition<S extends z.ZodType = z.ZodType> extends JobDefinitionBase<S> {
  readonly scope: 'system';
  run(ctx: SystemTxJobContext, data: z.output<S>): Promise<void>;
}

/** What an effect job may use outside its transactions. */
export interface EffectServices {
  mail: MailTransport;
  /** Public address of the application, for links (no trailing slash). */
  baseUrl: string;
}

/**
 * A tenant job with network I/O (email). PC-08 forbids that inside a database transaction, so
 * the job has three steps: `prepare` loads what is needed in one tenant transaction (null =
 * nothing to do any more), `perform` does the I/O with no transaction open, and `complete`
 * records the result in a second one. Delivery is at least once: a failure after `perform`
 * repeats all three steps.
 */
export interface TenantEffectJobDefinition<
  S extends z.ZodType = z.ZodType,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- erased in the registry
  P = any,
>
  extends JobDefinitionBase<S>, TenantJobBase {
  readonly scope: 'tenant_effect';
  prepare(ctx: TenantJobContext, data: z.output<S>): Promise<P | null>;
  perform(services: EffectServices, prepared: P): Promise<void>;
  complete(ctx: TenantJobContext, data: z.output<S>, prepared: P): Promise<void>;
}

export interface SystemTxJobContext extends SystemJobContext {
  /** A plain transaction: no tenant context, so tenant-owned tables stay closed. */
  tx: Transaction<Database>;
}

/** The same three steps for a job without a tenant. */
export interface SystemEffectJobDefinition<
  S extends z.ZodType = z.ZodType,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- erased in the registry
  P = any,
> extends JobDefinitionBase<S> {
  readonly scope: 'system_effect';
  prepare(ctx: SystemTxJobContext, data: z.output<S>): Promise<P | null>;
  perform(services: EffectServices, prepared: P): Promise<void>;
  complete(ctx: SystemTxJobContext, data: z.output<S>, prepared: P): Promise<void>;
}

export type JobDefinition =
  TenantJobDefinition | TenantEffectJobDefinition | SystemJobDefinition | SystemEffectJobDefinition;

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
  runsWhenSuspended?: boolean;
  run: (ctx: TenantJobContext, data: z.output<S>) => Promise<void>;
}): TenantJobDefinition<S> {
  const maxAttempts = def.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  checkBase(def.name, maxAttempts);
  return Object.freeze({
    scope: 'tenant',
    name: def.name,
    data: def.data,
    maxAttempts,
    runsWhenSuspended: def.runsWhenSuspended ?? false,
    run: def.run,
  });
}

export function defineTenantEffectJob<S extends z.ZodType, P>(
  def: Omit<TenantEffectJobDefinition<S, P>, 'scope' | 'maxAttempts'> & { maxAttempts?: number },
): TenantEffectJobDefinition<S, P> {
  const maxAttempts = def.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  checkBase(def.name, maxAttempts);
  return Object.freeze({ ...def, scope: 'tenant_effect', maxAttempts });
}

export function defineSystemEffectJob<S extends z.ZodType, P>(
  def: Omit<SystemEffectJobDefinition<S, P>, 'scope' | 'maxAttempts'> & { maxAttempts?: number },
): SystemEffectJobDefinition<S, P> {
  const maxAttempts = def.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  checkBase(def.name, maxAttempts);
  return Object.freeze({ ...def, scope: 'system_effect', maxAttempts });
}

export function defineSystemJob<S extends z.ZodType>(def: {
  name: string;
  data: S;
  maxAttempts?: number;
  run: (ctx: SystemTxJobContext, data: z.output<S>) => Promise<void>;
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
