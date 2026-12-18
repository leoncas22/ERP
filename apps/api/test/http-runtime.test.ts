import { randomBytes } from 'node:crypto';
import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { buildApp, CORRELATION_HEADER } from '../src/app.js';
import { AppError } from '../src/kernel/errors.js';
import { parseInput } from '../src/kernel/validation.js';

/**
 * API runtime foundation (P0.3.1): correlation ids, the localized error envelope, validation,
 * and logging without credentials. Test-only routes are added to a fresh instance; the
 * production route table is asserted separately (routes.test.ts).
 */

/** A same-origin browser request: passes the CSRF check (src/iam/http-security.ts). */
const SAME_ORIGIN = { origin: 'http://app.test', 'x-stockwise-request': '1' } as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function app(logStream?: Writable) {
  const instance = buildApp({
    config: { logLevel: 'info', version: 'test' },
    logger: logStream ? { stream: logStream } : false,
    probe: { check: () => Promise.resolve({ status: 'up', latencyMs: 0 }) },
    allowedOrigins: ['http://app.test'],
  });
  const Body = z.object({ name: z.string().min(2), quantity: z.number().positive() }).strict();
  instance.post('/api/v1/__test/validate', (req) => {
    parseInput(Body, req.body);
    return { ok: true };
  });
  instance.get('/api/v1/__test/conflict', () => {
    throw new AppError('PERIOD_LOCKED', { detail: 'lock date 2026-11-30' });
  });
  instance.get('/api/v1/__test/crash', () => {
    throw new Error('db host 10.0.0.7 refused: password=hunter2-SYNTH');
  });
  return instance;
}

describe('API runtime', () => {
  it('every response carries a fresh server-generated correlation id; client values are ignored', async () => {
    const a = app();
    const r1 = await a.inject({
      url: '/api/v1/health',
      headers: { 'x-request-id': 'client-chosen-id' },
    });
    const r2 = await a.inject({
      url: '/api/v1/health',
      headers: { [CORRELATION_HEADER]: 'client-chosen-id' },
    });
    await a.close();
    const c1 = r1.headers[CORRELATION_HEADER];
    const c2 = r2.headers[CORRELATION_HEADER];
    expect(c1).toMatch(UUID);
    expect(c2).toMatch(UUID);
    expect(c1).not.toBe(c2);
    expect(c2).not.toBe('client-chosen-id');
  });

  it('unknown routes return the NOT_FOUND envelope in the request language', async () => {
    const a = app();
    const en = await a.inject({ url: '/api/v1/nope' });
    const id = await a.inject({
      url: '/api/v1/nope',
      headers: { 'accept-language': 'id-ID,id;q=0.9' },
    });
    await a.close();
    expect(en.statusCode).toBe(404);
    expect(en.json()).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: 'The requested resource was not found.',
        correlationId: en.headers[CORRELATION_HEADER],
      },
    });
    expect(id.json<{ error: { message: string } }>().error.message).toBe(
      'Data yang diminta tidak ditemukan.',
    );
    expect(id.headers['content-language']).toBe('id');
  });

  it('validation failures return VALIDATION_FAILED with field codes, never the rejected values', async () => {
    const a = app();
    const secretish = `SYNTH-${randomBytes(6).toString('hex')}`;
    const res = await a.inject({
      method: 'POST',
      url: '/api/v1/__test/validate',
      headers: { ...SAME_ORIGIN, 'accept-language': 'id' },
      payload: { name: 'x', quantity: -1, password: secretish },
    });
    await a.close();
    expect(res.statusCode).toBe(422);
    const body = res.json<{
      error: { code: string; fields: { field: string; code: string; message: string }[] };
    }>();
    expect(body.error.code).toBe('VALIDATION_FAILED');
    expect(body.error.fields.map((f) => [f.field, f.code]).sort()).toEqual([
      ['(root)', 'unrecognized_keys'],
      ['name', 'too_small'],
      ['quantity', 'too_small'],
    ]);
    expect(body.error.fields[0]?.message).toMatch(/[a-z]/);
    expect(res.body).not.toContain(secretish);
  });

  it('a missing required field is reported as required', async () => {
    const a = app();
    const res = await a.inject({
      method: 'POST',
      url: '/api/v1/__test/validate',
      headers: SAME_ORIGIN,
      payload: { name: 'ab' },
    });
    await a.close();
    expect(res.json<{ error: { fields: unknown[] } }>().error.fields).toEqual([
      { field: 'quantity', code: 'required', message: 'This field is required.' },
    ]);
  });

  it('business errors use the 03 §2 code and status; the internal detail is not sent', async () => {
    const a = app();
    const res = await a.inject({ url: '/api/v1/__test/conflict' });
    await a.close();
    expect(res.statusCode).toBe(409);
    expect(res.json<{ error: { code: string } }>().error.code).toBe('PERIOD_LOCKED');
    expect(res.body).not.toContain('2026-11-30');
  });

  it('unexpected errors return INTERNAL_ERROR without internals, and the log has no credentials', async () => {
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk: Buffer, _e, cb) {
        lines.push(chunk.toString('utf8'));
        cb();
      },
    });
    const a = app(stream);
    const res = await a.inject({
      url: '/api/v1/__test/crash',
      headers: { authorization: 'Bearer SYNTH-abcdefghijklmnop', cookie: 'sid=SYNTH-cookie-value' },
    });
    await a.close();
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Something went wrong on our side. Please try again later.',
        correlationId: res.headers[CORRELATION_HEADER],
      },
    });
    expect(res.body).not.toMatch(/10\.0\.0\.7|hunter2/);
    const log = lines.join('');
    expect(log).toContain(String(res.headers[CORRELATION_HEADER]));
    expect(log).toContain('"correlationId"');
    expect(log).not.toMatch(/hunter2|SYNTH-abcdefghijklmnop|SYNTH-cookie-value/);
  });

  it('malformed JSON keeps its 4xx status with the generic localized REQUEST_ERROR', async () => {
    const a = app();
    const res = await a.inject({
      method: 'POST',
      url: '/api/v1/__test/validate',
      headers: { ...SAME_ORIGIN, 'content-type': 'application/json' },
      payload: '{"name": ',
    });
    await a.close();
    expect(res.statusCode).toBe(400);
    expect(res.json<{ error: { code: string } }>().error.code).toBe('REQUEST_ERROR');
  });
});
