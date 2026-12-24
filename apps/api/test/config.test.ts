import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig, loadWorkerConfig } from '../src/config.js';

const valid = {
  DATABASE_URL: 'postgres://u:p@localhost:5432/db', // secret-scan:allow (dummy)
  DATABASE_PLATFORM_URL: 'postgres://q:p@localhost:5432/db', // secret-scan:allow (dummy)
};

describe('loadConfig', () => {
  it('applies defaults when only the two database URLs are provided', () => {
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
    expect(() => loadConfig({ ...valid, DATABASE_URL: 'mysql://x' })).toThrow(/postgres/);
  });

  it('needs the connection of the platform role as well (P0.5e)', () => {
    expect(() => loadConfig({ DATABASE_URL: valid.DATABASE_URL })).toThrow(
      /DATABASE_PLATFORM_URL: DATABASE_PLATFORM_URL is required/,
    );
    expect(() => loadConfig({ ...valid, DATABASE_PLATFORM_URL: 'mysql://x' })).toThrow(/postgres/);
    expect(loadConfig(valid).platformDatabaseUrl).toBe(valid.DATABASE_PLATFORM_URL);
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

describe('worker email configuration (P0.5 plan §4: TLS outside local development)', () => {
  const mail = (env: Record<string, string> = {}) => loadWorkerConfig({ ...valid, ...env }).mail;
  const production = {
    NODE_ENV: 'production',
    APP_BASE_URL: 'https://erp.example.test/',
    SMTP_HOST: 'smtp.example.test',
    SMTP_SECURITY: 'starttls',
    MAIL_FROM: 'STOCKWISE <no-reply@example.test>',
  };

  it('defaults to the local mail catcher in development', () => {
    expect(mail()).toEqual({
      baseUrl: 'http://localhost:5173',
      host: 'localhost',
      port: 1025,
      security: 'none',
      auth: undefined,
      from: 'STOCKWISE <no-reply@stockwise.test>',
    });
  });

  it('accepts a TLS relay with credentials and picks the standard port', () => {
    const auth = { SMTP_USER: 'relay', SMTP_PASSWORD: 'dummy-value' }; // secret-scan:allow (dummy)
    expect(mail({ ...production, ...auth })).toMatchObject({
      baseUrl: 'https://erp.example.test',
      port: 587,
      auth: { user: 'relay' },
    });
    expect(mail({ ...production, SMTP_SECURITY: 'tls' }).port).toBe(465);
    expect(mail({ ...production, SMTP_PORT: '2525' }).port).toBe(2525);
  });

  it('production names every missing setting', () => {
    expect(() => mail({ NODE_ENV: 'production' })).toThrow(
      /APP_BASE_URL[^]*SMTP_HOST[^]*SMTP_SECURITY[^]*MAIL_FROM/,
    );
  });

  it.each([
    ['no TLS for a public address', { SMTP_SECURITY: 'none' }, /TLS .* is required outside local/],
    ['plain http for a public address', { APP_BASE_URL: 'http://erp.example.test' }, /https/],
    ['a base URL with a path', { APP_BASE_URL: 'https://erp.example.test/app' }, /origin/],
    ['a look-alike of localhost', { APP_BASE_URL: 'http://localhost.example.test' }, /https/],
    ['a user without a password', { SMTP_USER: 'relay' }, /go together/],
    [
      'a header break in the sender',
      { MAIL_FROM: 'A <a@example.test>\nBcc: b@x.test' },
      /MAIL_FROM/,
    ],
  ])('refuses %s', (_name, env, message) => {
    expect(() => mail({ ...production, ...env })).toThrow(message);
  });

  it('allows an unencrypted local catcher in the Compose stack, but never with credentials', () => {
    const compose = {
      ...production,
      APP_BASE_URL: 'http://localhost:8080',
      SMTP_HOST: 'mailpit',
      SMTP_SECURITY: 'none',
    };
    expect(mail(compose)).toMatchObject({ host: 'mailpit', security: 'none' });
    const secret = 'dummy-smtp-value'; // secret-scan:allow (dummy value under test)
    try {
      mail({ ...compose, SMTP_USER: 'relay', SMTP_PASSWORD: secret });
      expect.unreachable();
    } catch (e) {
      expect((e as Error).message).toMatch(/never sent without TLS/);
      expect((e as Error).message).not.toContain(secret);
    }
  });
});
