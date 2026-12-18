import { randomBytes } from 'node:crypto';
import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createLogger, REDACTED, sanitizeText } from '../src/kernel/logging.js';

/** Log redaction from the classification catalog (NFR-MNT-01, FR-AUD-06, FR-AUD-09). */

function capture() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _enc, cb) {
      lines.push(chunk.toString('utf8'));
      cb();
    },
  });
  return { lines, stream };
}

const synth = () => `SYNTH-${randomBytes(8).toString('hex')}`;

describe('structured logging', () => {
  it('censors credential-named keys at the top level and one level down', () => {
    const { lines, stream } = capture();
    const log = createLogger({ level: 'info' }, stream);
    const values = Array.from({ length: 8 }, synth);
    log.info(
      {
        password: values[0],
        refreshToken: values[1],
        user: { password: values[2], apiKey: values[3], name: 'visible-name' },
        req: { headers: { authorization: `Bearer ${values[4]}`, cookie: values[5] } },
        totp_secret: values[6],
        recoveryCodes: [values[7]],
      },
      'login attempt',
    );
    const out = lines.join('');
    for (const v of values) expect(out).not.toContain(v);
    expect(out).toContain(REDACTED);
    expect(out).toContain('visible-name');
  });

  it('sanitizes credential-shaped text in messages and error messages/stacks', () => {
    const { lines, stream } = capture();
    const log = createLogger({ level: 'info' }, stream);
    const pw = synth();
    log.warn(`connecting to postgres://app_runtime:${pw}@db:5432/x failed`);
    log.error({ err: new Error(`token=${pw} rejected`) }, 'request failed');
    const out = lines.join('');
    expect(out).not.toContain(pw);
    expect(out).toContain(REDACTED);
  });

  it('writes JSON lines with ISO timestamps and base fields', () => {
    const { lines, stream } = capture();
    createLogger({ level: 'info', base: { service: 'test' } }, stream).info({ a: 1 }, 'hello');
    const entry = JSON.parse(lines[0] ?? '{}') as Record<string, unknown>;
    expect(entry).toMatchObject({ service: 'test', a: 1, msg: 'hello', level: 30 });
    expect(String(entry.time)).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('sanitizeText leaves ordinary text intact', () => {
    expect(sanitizeText('stock opname OPN-2026-000001 posted')).toBe(
      'stock opname OPN-2026-000001 posted',
    );
  });
});
