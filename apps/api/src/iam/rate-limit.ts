import { createHash } from 'node:crypto';
import {
  type RateLimiterAbstract,
  RateLimiterMemory,
  RateLimiterPostgres,
  RateLimiterRes,
} from 'rate-limiter-flexible';
import type { createPgPool } from '../db.js';
import { RATE_LIMITS, type RateLimitName } from './policy.js';

type PgPool = ReturnType<typeof createPgPool>;

/**
 * Attempt limiting (NFR-SEC-07, MFA-09; 08 §12.6) on rate-limiter-flexible.
 * Production uses its PostgreSQL store on iam.rate_limits (created by migration 0005, so the
 * library never runs DDL), which keeps limits consistent across API replicas.
 *
 * Keys are SHA-256 digests of the limiter name and its parts (email, IP, identity id): the
 * table never holds raw emails or addresses.
 */

export interface RateLimitDecision {
  blocked: boolean;
  retryAfterMs: number;
}

export interface AttemptLimiter {
  /** Is the key already out of attempts? Does not count anything. */
  check(name: RateLimitName, ...parts: string[]): Promise<RateLimitDecision>;
  /** Counts one failed (or, for loginIp, any) attempt. */
  fail(name: RateLimitName, ...parts: string[]): Promise<void>;
  /**
   * Counts one attempt and says whether it is over the limit, in one atomic step: concurrent
   * requests cannot pass together the way a separate check and count could.
   */
  take(name: RateLimitName, ...parts: string[]): Promise<RateLimitDecision>;
  /** Clears the counter after a success. */
  reset(name: RateLimitName, ...parts: string[]): Promise<void>;
}

function digest(name: string, parts: string[]): string {
  return createHash('sha256')
    .update([name, ...parts].join('\u0000'), 'utf8')
    .digest('hex');
}

function build(make: (name: RateLimitName) => RateLimiterAbstract): AttemptLimiter {
  const limiters = new Map<RateLimitName, RateLimiterAbstract>();
  const get = (name: RateLimitName) => {
    let l = limiters.get(name);
    if (!l) {
      l = make(name);
      limiters.set(name, l);
    }
    return l;
  };
  return {
    async check(name, ...parts) {
      const res = await get(name).get(digest(name, parts));
      if (!res || res.consumedPoints < RATE_LIMITS[name].points) {
        return { blocked: false, retryAfterMs: 0 };
      }
      return { blocked: true, retryAfterMs: Math.max(res.msBeforeNext, 1000) };
    },
    async fail(name, ...parts) {
      try {
        await get(name).consume(digest(name, parts), 1);
      } catch (error) {
        // Over the limit is expected here; only store errors propagate.
        if (!(error instanceof RateLimiterRes)) throw error;
      }
    },
    async take(name, ...parts) {
      try {
        await get(name).consume(digest(name, parts), 1);
        return { blocked: false, retryAfterMs: 0 };
      } catch (error) {
        if (!(error instanceof RateLimiterRes)) throw error;
        return { blocked: true, retryAfterMs: Math.max(error.msBeforeNext, 1000) };
      }
    },
    async reset(name, ...parts) {
      await get(name).delete(digest(name, parts));
    },
  };
}

const opts = (name: RateLimitName) => ({
  keyPrefix: `rl_${name}`,
  points: RATE_LIMITS[name].points,
  duration: Math.ceil(RATE_LIMITS[name].durationMs / 1000),
});

export function createPostgresLimiter(pool: PgPool): AttemptLimiter {
  return build(
    (name) =>
      new RateLimiterPostgres({
        ...opts(name),
        storeClient: pool,
        storeType: 'pool',
        schemaName: 'iam',
        tableName: 'rate_limits',
        tableCreated: true,
        clearExpiredByTimeout: true,
      }),
  );
}

/** Single-process store for unit tests that do not need PostgreSQL. */
export function createMemoryLimiter(): AttemptLimiter {
  return build((name) => new RateLimiterMemory(opts(name)));
}
