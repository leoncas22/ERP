/**
 * Actor identities (SY-04, FR-AUD-02). Work that no person performs directly runs under a
 * named service identity, so every audit record has an attributable actor. When a person
 * caused the work (e.g. enqueued a job), their user id is carried as "on behalf of".
 */

export const SERVICE_IDENTITIES = {
  /** Background jobs executed by the Graphile Worker runtime. */
  jobRuntime: 'system:job-runtime',
  /** Data changes made by a migration (0006 backfill, written in SQL with this id). */
  migration: 'system:migration',
  /** The development seed (never runs in production). */
  devSeed: 'system:dev-seed',
  /** The command line that adds platform operators (db/cli.ts). */
  operatorCli: 'system:operator-cli',
} as const;

export type ServiceIdentity = (typeof SERVICE_IDENTITIES)[keyof typeof SERVICE_IDENTITIES];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type Actor =
  | Readonly<{ type: 'user'; id: string; supportSessionId?: string; onBehalfOf?: undefined }>
  | Readonly<{ type: 'service'; id: ServiceIdentity; onBehalfOf?: string }>;

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

export function isServiceIdentity(value: unknown): value is ServiceIdentity {
  return (Object.values(SERVICE_IDENTITIES) as string[]).includes(value as string);
}

export function serviceActor(id: ServiceIdentity, onBehalfOf?: string): Actor {
  return onBehalfOf === undefined ? { type: 'service', id } : { type: 'service', id, onBehalfOf };
}

/** Correlation ids accepted in logs, job payloads and audit records. */
export const CORRELATION_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;
