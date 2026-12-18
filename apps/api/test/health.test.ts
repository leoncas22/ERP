import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import type { DatabaseProbe, DatabaseProbeResult } from '../src/db.js';

const config = { logLevel: 'silent', version: '0.1.0-test' };
const probeReturning = (r: DatabaseProbeResult): DatabaseProbe => ({
  check: () => Promise.resolve(r),
});

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe('GET /api/v1/health (liveness)', () => {
  it('returns 200 without consulting the database', async () => {
    let called = false;
    app = buildApp({
      config,
      logger: false,
      probe: {
        check: () => {
          called = true;
          return Promise.resolve({ status: 'up', latencyMs: 0 });
        },
      },
    });
    const res = await app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.json()).toMatchObject({
      status: 'ok',
      service: 'stockwise-api',
      version: '0.1.0-test',
    });
    expect(called).toBe(false);
  });
});

describe('GET /api/v1/ready (readiness)', () => {
  it('returns 200 when the database is up', async () => {
    app = buildApp({
      config,
      logger: false,
      probe: probeReturning({ status: 'up', latencyMs: 3 }),
    });
    const res = await app.inject({ method: 'GET', url: '/api/v1/ready' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      status: 'ready',
      checks: { database: { status: 'up', latencyMs: 3 } },
    });
  });

  it('returns 503 without leaking error details when the database is down', async () => {
    app = buildApp({
      config,
      logger: false,
      probe: probeReturning({
        status: 'down',
        latencyMs: 5,
        reason: 'error',
        error: new Error('password authentication failed for user "secret_user"'),
      }),
    });
    const res = await app.inject({ method: 'GET', url: '/api/v1/ready' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({
      status: 'not_ready',
      checks: { database: { status: 'down', latencyMs: 5 } },
    });
    expect(res.body).not.toContain('secret_user');
  });
});

describe('error handler', () => {
  it('returns a generic 500 body that does not leak the internal error message', async () => {
    app = buildApp({
      config,
      logger: false,
      probe: probeReturning({ status: 'up', latencyMs: 0 }),
    });
    app.get('/boom', () => {
      throw new Error('connection string postgres://internal-detail');
    });
    const res = await app.inject({ method: 'GET', url: '/boom' });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Something went wrong on our side. Please try again later.',
        correlationId: res.headers['x-correlation-id'],
      },
    });
    expect(res.body).not.toContain('internal-detail');
  });
});

describe('unknown routes', () => {
  it('returns a structured 404', async () => {
    app = buildApp({
      config,
      logger: false,
      probe: probeReturning({ status: 'up', latencyMs: 0 }),
    });
    const res = await app.inject({ method: 'GET', url: '/api/v1/does-not-exist' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: 'The requested resource was not found.',
        correlationId: res.headers['x-correlation-id'],
      },
    });
  });
});
