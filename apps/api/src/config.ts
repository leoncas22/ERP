import { z } from 'zod';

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
