import { createServer, type Server } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type { MailConfig } from '../src/config.js';
import { createMemoryLimiter } from '../src/iam/rate-limit.js';
import { sanitizeText } from '../src/kernel/logging.js';
import {
  invitationMessage,
  memberSecurityMessage,
  OWNER_NOTICES,
  privilegedRoleMessage,
  SECURITY_NOTICES,
  securityMessage,
  tenantStatusMessage,
} from '../src/notifications/messages.js';
import { createSmtpTransport } from '../src/notifications/smtp.js';

/** P0.5c email: texts, and SMTP delivery against a small in-process server (no Mailpit). */

const LINK = `https://erp.example.test/invitation#${'A'.repeat(43)}`;
const base = {
  to: 'rina@example.test',
  tenantName: 'Toko "A" & <B>',
  inviterName: 'Budi',
  note: 'Halo <script>\nsampai jumpa',
  link: LINK,
  expiresAt: new Date('2027-01-01T18:30:00Z'),
};

describe('email texts (UX-L10N-01)', () => {
  it('writes the invitation in both languages, with the expiry in WIB', () => {
    const en = invitationMessage({ ...base, language: 'en' });
    expect(en.subject).toBe('Invitation to join Toko "A" & <B> on STOCKWISE');
    expect(en.text).toContain(LINK);
    expect(en.text).toMatch(/expires on 2 January 2027.*01:30 WIB/);
    const id = invitationMessage({ ...base, language: 'id' });
    expect(id.text).toContain('Budi mengundang Anda');
    expect(id.text).toMatch(/2 Januari 2027.*01[.:]30 WIB/);
    expect(id.html).toContain('<html lang="id">');
    for (const m of [en, id]) expect(m.text + m.html + m.subject).not.toMatch(/\{\{|mail\.[a-z]/);
  });

  it('escapes what people typed and uses black and white only', () => {
    const { html } = invitationMessage({ ...base, language: 'en' });
    expect(html).toContain('Halo &lt;script&gt;<br>sampai jumpa');
    expect(html).toContain('Toko &quot;A&quot; &amp; &lt;B&gt;');
    expect(html).not.toContain('<script>');
    expect([...new Set(html.match(/#[0-9a-f]{3,6}(?=[;"])/g))].sort()).toEqual(['#000', '#fff']);
  });

  it('a name with line breaks cannot add a header or a line to the subject', () => {
    const m = invitationMessage({
      ...base,
      tenantName: 'A\r\nBcc: x@example.test',
      language: 'en',
    });
    expect(m.subject).toBe('Invitation to join A Bcc: x@example.test on STOCKWISE');
  });

  it('tells Owners about administrator role changes', () => {
    const m = privilegedRoleMessage({
      to: 'o@example.test',
      language: 'id',
      tenantName: 'Toko A',
      subjectName: 'Rina',
      role: 'TA',
      change: 'removed',
      self: false,
    });
    expect(m.subject).toBe('Peran administrator berubah di Toko A');
    expect(m.text).toContain('Rina tidak lagi memiliki peran');
  });

  it('every security notice has its own text in both languages, with time and advice', () => {
    const occurredAt = new Date('2027-01-01T18:30:00Z');
    for (const language of ['en', 'id'] as const) {
      const person = SECURITY_NOTICES.map((notice) =>
        securityMessage({ to: 'r@example.test', language, notice, occurredAt }),
      );
      const owners = OWNER_NOTICES.map((notice) =>
        memberSecurityMessage({
          to: 'o@example.test',
          language,
          tenantName: 'Toko <A>',
          subjectName: 'Rina',
          subjectEmail: 'rina@example.test',
          notice,
          occurredAt,
        }),
      );
      expect(new Set(person.map((m) => m.subject)).size).toBe(SECURITY_NOTICES.length);
      expect(new Set(owners.map((m) => m.text)).size).toBe(OWNER_NOTICES.length);
      for (const m of [...person, ...owners]) {
        expect(m.text + m.subject).not.toMatch(/\{\{|mail\.[a-z]/);
        expect(m.text).toMatch(/2027.*01[.:]30 WIB/);
        expect(m.html).not.toContain('href');
      }
      for (const m of owners) {
        expect(m.text).toMatch(/Rina.*rina@example\.test/);
        expect(m.html).toContain('Toko &lt;A&gt;');
      }
    }
  });

  it('a previous address is told what happened and why, and never to reset the password', () => {
    const occurredAt = new Date('2027-01-01T18:30:00Z');
    for (const language of ['en', 'id'] as const) {
      for (const notice of SECURITY_NOTICES) {
        const input = { to: 'old@example.test', language, notice, occurredAt };
        const now = securityMessage(input);
        const former = securityMessage({ ...input, former: true });
        expect(former.subject).toBe(now.subject);
        expect(former.text).not.toBe(now.text);
        expect(former.text + former.html).not.toMatch(/\{\{|mail\.[a-z]|href|https?:/);
        expect(former.text).toMatch(/2027.*01[.:]30 WIB/);
        // Resetting is what the current address is advised to do; this one cannot any more.
        expect(now.text).toMatch(language === 'en' ? /Forgot your password/ : /Lupa kata sandi/);
        expect(former.text).not.toMatch(/Forgot your password|Lupa kata sandi/);
      }
    }
  });

  it('Owners learn that their tenant was suspended or works again, without a link', () => {
    for (const language of ['en', 'id'] as const) {
      const [off, on] = (['suspended', 'reactivated'] as const).map((change) =>
        tenantStatusMessage({
          to: 'o@example.test',
          language,
          tenantName: 'Toko <A>',
          change,
          occurredAt: new Date('2027-01-01T18:30:00Z'),
        }),
      );
      expect(off!.subject).not.toBe(on!.subject);
      for (const m of [off!, on!]) {
        expect(m.subject).toContain('Toko <A>');
        expect(m.html).toContain('Toko &lt;A&gt;');
        expect(m.text).toMatch(/2027.*01[.:]30 WIB/);
        expect(m.text + m.html).not.toMatch(/\{\{|mail\.[a-z]|href/);
      }
    }
  });

  it('an emailed link that reaches a log line is redacted', () => {
    for (const link of [LINK, LINK.replace('/invitation#', '/password-reset#')]) {
      expect(sanitizeText(`GET ${link} failed`)).not.toContain('AAAA');
    }
  });
});

describe('SMTP delivery', () => {
  let server: Server | undefined;
  afterEach(() => new Promise<void>((r) => (server ? server.close(() => r()) : r())));

  /** A minimal SMTP server. `rcpt` is its answer to the recipient. */
  async function smtp(rcpt = '250 ok') {
    const received: string[] = [];
    server = createServer((s) => {
      let data = false;
      s.on('error', () => undefined);
      s.write('220 test ESMTP\r\n');
      s.on('data', (chunk) => {
        const text = chunk.toString('utf8');
        received.push(text);
        if (data) {
          if (received.join('').includes('\r\n.\r\n')) {
            data = false;
            s.write('250 queued\r\n');
          }
        } else if (/^EHLO/i.test(text)) s.write('250 test\r\n');
        else if (/^RCPT/i.test(text)) s.write(`${rcpt}\r\n`);
        else if (/^DATA/i.test(text)) {
          data = true;
          s.write('354 go\r\n');
        } else if (/^QUIT/i.test(text)) s.end('221 bye\r\n');
        else s.write('250 ok\r\n');
      });
    });
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    return { port, received };
  }
  const transport = (port: number, security: MailConfig['security'] = 'none') =>
    createSmtpTransport({
      baseUrl: 'http://localhost:5173',
      host: '127.0.0.1',
      port,
      security,
      auth: undefined,
      from: 'STOCKWISE <no-reply@stockwise.test>',
    });
  const message = invitationMessage({ ...base, language: 'en' });

  it('sends one message with text and HTML parts to one recipient', async () => {
    const { port, received } = await smtp();
    await transport(port).send(message);
    const all = received.join('');
    expect(all.match(/RCPT TO/g)).toHaveLength(1);
    expect(all).toContain('RCPT TO:<rina@example.test>');
    expect(all).toContain('From: STOCKWISE <no-reply@stockwise.test>');
    expect(all).toContain('Auto-Submitted: auto-generated');
    expect(all).toContain('text/plain');
    expect(all).toContain('text/html');
  });

  it('starttls refuses a server that offers no encryption: nothing is sent', async () => {
    const { port, received } = await smtp();
    await expect(transport(port, 'starttls').send(message)).rejects.toThrow(
      /^email delivery failed: [A-Z]+/,
    );
    expect(received.join('')).not.toMatch(/MAIL FROM|RCPT|invitation/);
  });

  it('errors carry codes only, never the address or the link the server quoted', async () => {
    const { port } = await smtp(`550 no such user rina@example.test ${LINK}`);
    const error = await transport(port)
      .send(message)
      .then(() => undefined)
      .catch((e: unknown) => e as Error);
    expect(error?.message).toBe('email delivery failed: EENVELOPE (550)');
    expect(`${error?.stack} ${JSON.stringify(error)}`).not.toMatch(/rina|invitation#/);
    expect(error?.cause).toBeUndefined();
  });
});

describe('limiter take()', () => {
  it('counts and decides in one step, also for concurrent requests', async () => {
    const l = createMemoryLimiter();
    const all = await Promise.all(
      Array.from({ length: 25 }, () => l.take('inviteAccept', '203.0.113.9')),
    );
    expect(all.filter((d) => !d.blocked)).toHaveLength(20);
    expect(all.at(-1)!.retryAfterMs).toBeGreaterThan(14 * 60_000);
    expect((await l.take('inviteAccept', '203.0.113.10')).blocked).toBe(false);
  });
});
