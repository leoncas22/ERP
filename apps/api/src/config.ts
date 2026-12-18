import { isIP } from 'node:net';
import { z } from 'zod';
import { KeyringError, parseKeyring, type SecretKeyring } from './iam/crypto.js';

/**
 * Environment configuration. Parsed once at startup and validated strictly:
 * the process refuses to start on missing or malformed values (fail fast).
 */
const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_HOST: z.string().min(1).default('0.0.0.0'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z
    .string()
    .min(1, 'DATABASE_URL is required')
    .refine((v) => /^postgres(ql)?:\/\//.test(v), 'DATABASE_URL must be a postgres:// URL'),
  DB_READY_TIMEOUT_MS: z.coerce.number().int().min(100).max(30000).default(2000),
  APP_VERSION: z.string().min(1).default('0.1.0'),
});

export type AppConfig = Readonly<{
  nodeEnv: 'development' | 'test' | 'production';
  host: string;
  port: number;
  logLevel: string;
  databaseUrl: string;
  dbReadyTimeoutMs: number;
  version: string;
}>;

const WorkerEnvSchema = z.object({
  NODE_ENV: EnvSchema.shape.NODE_ENV,
  LOG_LEVEL: EnvSchema.shape.LOG_LEVEL,
  DATABASE_URL: EnvSchema.shape.DATABASE_URL,
  APP_VERSION: EnvSchema.shape.APP_VERSION,
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(20).default(4),
  WORKER_POLL_INTERVAL_MS: z.coerce.number().int().min(100).max(60000).default(2000),
  WORKER_HEARTBEAT_FILE: z.string().min(1).optional(),
});

export type WorkerConfig = Readonly<{
  nodeEnv: 'development' | 'test' | 'production';
  logLevel: string;
  databaseUrl: string;
  version: string;
  concurrency: number;
  pollIntervalMs: number;
  heartbeatFile: string | undefined;
}>;

export class ConfigError extends Error {
  constructor(readonly issues: string[]) {
    super(`Invalid environment configuration:\n- ${issues.join('\n- ')}`);
    this.name = 'ConfigError';
  }
}

function issues(error: z.ZodError): string[] {
  // Report variable names and rules only; never echo values (they may be secrets).
  return error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`);
}

/** Background worker configuration (src/worker.ts). */
export function loadWorkerConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const parsed = WorkerEnvSchema.safeParse(env);
  if (!parsed.success) throw new ConfigError(issues(parsed.error));
  const e = parsed.data;
  return Object.freeze({
    nodeEnv: e.NODE_ENV,
    logLevel: e.LOG_LEVEL,
    databaseUrl: e.DATABASE_URL,
    version: e.APP_VERSION,
    concurrency: e.WORKER_CONCURRENCY,
    pollIntervalMs: e.WORKER_POLL_INTERVAL_MS,
    heartbeatFile: e.WORKER_HEARTBEAT_FILE,
  });
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) throw new ConfigError(issues(parsed.error));
  const e = parsed.data;
  return Object.freeze({
    nodeEnv: e.NODE_ENV,
    host: e.API_HOST,
    port: e.API_PORT,
    logLevel: e.LOG_LEVEL,
    databaseUrl: e.DATABASE_URL,
    dbReadyTimeoutMs: e.DB_READY_TIMEOUT_MS,
    version: e.APP_VERSION,
  });
}

// ---- Authentication (P0.4) --------------------------------------------------------------

export type AuthConfig = Readonly<{
  /** Origins allowed to send state-changing requests (CSRF). */
  appOrigins: readonly string[];
  /** Proxies whose X-Forwarded-For is trusted (IPs or CIDRs); empty = trust none (PD-04). */
  trustedProxies: readonly string[];
  /** TOTP secret encryption keys (08 §12.6). */
  mfaKeyring: SecretKeyring;
}>;

const DEV_ORIGINS = 'http://localhost:5173,http://localhost:8080';

function isProxyEntry(v: string): boolean {
  const [addr, bits, extra] = v.split('/');
  if (extra !== undefined || !addr || isIP(addr) === 0) return false;
  if (bits === undefined) return true;
  const n = Number(bits);
  return Number.isInteger(n) && n >= 0 && n <= (isIP(addr) === 4 ? 32 : 128);
}

function isOrigin(value: string): boolean {
  try {
    const u = new URL(value);
    return (
      (u.protocol === 'https:' || u.protocol === 'http:') && u.origin === value.replace(/\/$/, '')
    );
  } catch {
    return false;
  }
}

const list = (v: string | undefined) =>
  (v ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

const AuthEnvSchema = z.object({
  NODE_ENV: EnvSchema.shape.NODE_ENV,
  APP_ORIGINS: z.string().optional(),
  TRUSTED_PROXIES: z.string().optional(),
  MFA_ENCRYPTION_KEYS: z.string().min(1, 'MFA_ENCRYPTION_KEYS is required'),
  MFA_ACTIVE_KEY_ID: z.string().min(1, 'MFA_ACTIVE_KEY_ID is required'),
});

export function loadAuthConfig(env: NodeJS.ProcessEnv = process.env): AuthConfig {
  const parsed = AuthEnvSchema.safeParse(env);
  if (!parsed.success) throw new ConfigError(issues(parsed.error));
  const e = parsed.data;
  const problems: string[] = [];

  if (e.NODE_ENV === 'production' && !e.APP_ORIGINS)
    problems.push('APP_ORIGINS: required in production');
  const appOrigins = list(e.APP_ORIGINS ?? DEV_ORIGINS);
  for (const o of appOrigins) {
    if (!isOrigin(o))
      problems.push('APP_ORIGINS: each entry must be an origin like https://erp.example.com');
  }
  if (appOrigins.length === 0) problems.push('APP_ORIGINS: at least one origin is required');

  const trustedProxies = list(e.TRUSTED_PROXIES);
  if (trustedProxies.some((p) => !isProxyEntry(p))) {
    problems.push('TRUSTED_PROXIES: each entry must be an IP address or CIDR');
  }

  let mfaKeyring: SecretKeyring | undefined;
  try {
    mfaKeyring = parseKeyring(e.MFA_ENCRYPTION_KEYS, e.MFA_ACTIVE_KEY_ID);
  } catch (err) {
    if (!(err instanceof KeyringError)) throw err;
    problems.push(`MFA_ENCRYPTION_KEYS: ${err.message}`);
  }
  if (problems.length > 0 || !mfaKeyring) throw new ConfigError([...new Set(problems)]);
  return Object.freeze({ appOrigins, trustedProxies, mfaKeyring });
}
