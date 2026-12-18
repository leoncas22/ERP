/** View models for the P0.1 system-status screen. Pure functions: unit-tested. */

export type CheckState = 'checking' | 'up' | 'down';

export interface ApiStatus {
  state: CheckState;
  version?: string;
  uptimeSeconds?: number;
}

export interface DatabaseStatus {
  state: CheckState;
  latencyMs?: number;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** Maps an HTTP result of GET /api/v1/health to the API card state. */
export function toApiStatus(httpStatus: number, body: unknown): ApiStatus {
  if (httpStatus !== 200 || !isRecord(body) || body.status !== 'ok') return { state: 'down' };
  const status: ApiStatus = { state: 'up' };
  if (typeof body.version === 'string') status.version = body.version;
  if (typeof body.uptimeSeconds === 'number') status.uptimeSeconds = body.uptimeSeconds;
  return status;
}

/** Maps an HTTP result of GET /api/v1/ready to the database card state. */
export function toDatabaseStatus(httpStatus: number, body: unknown): DatabaseStatus {
  const database =
    isRecord(body) && isRecord(body.checks) && isRecord(body.checks.database)
      ? body.checks.database
      : undefined;
  if (httpStatus !== 200 || database?.status !== 'up') return { state: 'down' };
  return typeof database.latencyMs === 'number'
    ? { state: 'up', latencyMs: database.latencyMs }
    : { state: 'up' };
}

export type DurationUnit = 'd' | 'h' | 'm' | 's';

/** Formats seconds as a compact duration, e.g. 3725 -> "1h 2m" (units are localizable). */
export function formatUptime(
  totalSeconds: number,
  unit: (u: DurationUnit, value: number) => string = (u, v) => `${v}${u}`,
): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${unit('d', d)} ${unit('h', h)}`;
  if (h > 0) return `${unit('h', h)} ${unit('m', m)}`;
  if (m > 0) return `${unit('m', m)} ${unit('s', s % 60)}`;
  return unit('s', s);
}
