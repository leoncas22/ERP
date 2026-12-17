import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../src/config.js';

const valid = { DATABASE_URL: 'postgres://u:p@localhost:5432/db' }; // secret-scan:allow (dummy)

describe('loadConfig', () => {
  it('applies defaults when only DATABASE_URL is provided', () => {
    const c = loadConfig(valid);
    expect(c).toMatchObject({
      nodeEnv: 'development',
      host: '0.0.0.0',
      port: 3000,
      logLevel: 'info',
      dbReadyTimeoutMs: 2000,
    });
  });

  it('coerces numeric variables', () => {
    expect(loadConfig({ ...valid, API_PORT: '4100' }).port).toBe(4100);
  });

  it('fails fast when DATABASE_URL is missing', () => {
    expect(() => loadConfig({})).toThrow(ConfigError);
  });

  it('rejects a non-postgres DATABASE_URL', () => {
    expect(() => loadConfig({ DATABASE_URL: 'mysql://x' })).toThrow(/postgres/);
  });

  it('rejects an out-of-range port', () => {
    expect(() => loadConfig({ ...valid, API_PORT: '70000' })).toThrow(ConfigError);
  });

  it('never includes variable values in the error message', () => {
    const secret = 'super-secret-value'; // secret-scan:allow (dummy value under test)
    try {
      loadConfig({ DATABASE_URL: secret });
      expect.unreachable();
    } catch (e) {
      expect((e as Error).message).not.toContain(secret);
    }
  });

  it('returns a frozen object', () => {
    expect(Object.isFrozen(loadConfig(valid))).toBe(true);
  });
});
