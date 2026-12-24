import { createTransport } from 'nodemailer';
import type { MailConfig } from '../config.js';
import { MailDeliveryError, type MailTransport } from './mail.js';

/**
 * SMTP delivery with Nodemailer. With `starttls` or `tls` the connection must be encrypted and
 * the server certificate valid, otherwise nothing is sent. `none` is accepted by the
 * configuration for local development only (Mailpit).
 */
export function createSmtpTransport(cfg: MailConfig): MailTransport {
  const smtp = createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.security === 'tls',
    requireTLS: cfg.security === 'starttls',
    ignoreTLS: cfg.security === 'none',
    tls: { minVersion: 'TLSv1.2' },
    ...(cfg.auth ? { auth: { user: cfg.auth.user, pass: cfg.auth.password } } : {}),
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 30_000,
    // Message content never makes the server read files or fetch URLs.
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  return {
    async send(m) {
      try {
        await smtp.sendMail({
          from: cfg.from,
          to: { name: '', address: m.to },
          subject: m.subject,
          text: m.text,
          html: m.html,
          headers: { 'Auto-Submitted': 'auto-generated' },
        });
      } catch (error) {
        const e = error as { code?: unknown; responseCode?: unknown };
        throw new MailDeliveryError(
          typeof e.code === 'string' && /^[A-Z_]{2,40}$/.test(e.code) ? e.code : 'UNKNOWN',
          typeof e.responseCode === 'number' ? e.responseCode : undefined,
        );
      }
    },
  };
}
