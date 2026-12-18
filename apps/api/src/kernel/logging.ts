import pino, { type DestinationStream, type Logger, type LoggerOptions } from 'pino';
import { LOG_REDACT_KEYS, SECRET_VALUE_PATTERNS } from './classification.js';

/**
 * Structured logging (08 §13.3, NFR-MNT-01). One pino configuration for the API and the
 * worker, with redaction driven by the classification catalog:
 *   - credential-named keys are censored at the top level and one level down;
 *   - request credentials (Authorization, Cookie, Set-Cookie) are censored;
 *   - message strings and error messages/stacks have credential-looking values replaced.
 */

export const REDACTED = '[REDACTED]';

const bracket = (key: string) => (/^[A-Za-z_$][\w$]*$/.test(key) ? `.${key}` : `["${key}"]`);

export const LOG_REDACT_PATHS: readonly string[] = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  ...LOG_REDACT_KEYS.flatMap((k) => {
    const access = bracket(k);
    return [access.startsWith('.') ? k : access, `*${access}`];
  }),
];

const GLOBAL_PATTERNS = SECRET_VALUE_PATTERNS.map((p) => new RegExp(p.source, `${p.flags}g`));

/** Replaces every credential-looking substring with a marker. */
export function sanitizeText(text: string): string {
  let out = text;
  for (const p of GLOBAL_PATTERNS) out = out.replace(p, REDACTED);
  return out;
}

function errSerializer(err: unknown): unknown {
  const base = pino.stdSerializers.err(err as Error) as unknown as Record<string, unknown>;
  if (typeof base !== 'object' || base === null) return base;
  const copy: Record<string, unknown> = { ...base };
  if (typeof copy.message === 'string') copy.message = sanitizeText(copy.message);
  if (typeof copy.stack === 'string') copy.stack = sanitizeText(copy.stack);
  return copy;
}

export interface LoggerConfig {
  level: string;
  /** Static fields on every line, e.g. `{ service: 'stockwise-worker' }`. */
  base?: Record<string, unknown>;
}

export function loggerOptions(cfg: LoggerConfig): LoggerOptions {
  return {
    level: cfg.level,
    base: cfg.base ?? null,
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: { paths: [...LOG_REDACT_PATHS], censor: REDACTED },
    serializers: { err: errSerializer, error: errSerializer },
    hooks: {
      logMethod(args, method) {
        // Sanitizes the message (and printf-style arguments); objects are covered by `redact`.
        const cleaned = args.map((a: unknown) => (typeof a === 'string' ? sanitizeText(a) : a));
        method.apply(this, cleaned as Parameters<typeof method>);
      },
    },
  };
}

export function createLogger(cfg: LoggerConfig, destination?: DestinationStream): Logger {
  return destination ? pino(loggerOptions(cfg), destination) : pino(loggerOptions(cfg));
}

export type { Logger } from 'pino';
