import { describe, expect, it } from 'vitest';
import { formatUptime, toApiStatus, toDatabaseStatus } from './status';

describe('toApiStatus', () => {
  it('is up for a healthy 200 response', () => {
    expect(toApiStatus(200, { status: 'ok', version: '0.1.0', uptimeSeconds: 12 })).toEqual({
      state: 'up',
      version: '0.1.0',
      uptimeSeconds: 12,
    });
  });
  it('is down when the API is unreachable', () => {
    expect(toApiStatus(0, null)).toEqual({ state: 'down' });
  });
  it('is down for an unexpected body', () => {
    expect(toApiStatus(200, '<html>')).toEqual({ state: 'down' });
  });
  it('is down for a 5xx response', () => {
    expect(toApiStatus(502, { status: 'ok' })).toEqual({ state: 'down' });
  });
});

describe('toDatabaseStatus', () => {
  it('is up when readiness reports the database up', () => {
    expect(
      toDatabaseStatus(200, {
        status: 'ready',
        checks: { database: { status: 'up', latencyMs: 4 } },
      }),
    ).toEqual({ state: 'up', latencyMs: 4 });
  });
  it('is down for a 503 readiness response', () => {
    expect(
      toDatabaseStatus(503, { status: 'not_ready', checks: { database: { status: 'down' } } }),
    ).toEqual({ state: 'down' });
  });
  it('is down when the response has no database check', () => {
    expect(toDatabaseStatus(200, { status: 'ready' })).toEqual({ state: 'down' });
  });
});

describe('formatUptime', () => {
  it.each([
    [0, '0s'],
    [59, '59s'],
    [61, '1m 1s'],
    [3725, '1h 2m'],
    [90061, '1d 1h'],
    [-5, '0s'],
  ])('%i seconds -> %s', (input, expected) => {
    expect(formatUptime(input)).toBe(expected);
  });
});
