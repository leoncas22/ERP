import { createTranslator, type Language } from '../i18n/index.js';
import type { MailMessage } from './mail.js';

/**
 * Email texts (UX-L10N-01): plain text plus a simple black-and-white HTML version, in the
 * recipient's language. Values from people (names, the invitation message) are escaped in HTML.
 */

const translator = createTranslator();

const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
/** One line, for subjects and names. */
const line = (s: string) => s.replace(/\s+/g, ' ').trim();

type Block = { text: string } | { quote: string } | { link: string; label: string };

function compose(to: string, language: Language, subject: string, blocks: Block[]): MailMessage {
  const footer = translator.t(language, 'mail.footer');
  const all: Block[] = [...blocks, { text: footer }];
  const text = all
    .map((b) => ('text' in b ? b.text : 'quote' in b ? `"${b.quote}"` : `${b.label}:\n${b.link}`))
    .join('\n\n');
  const body = all
    .map((b) => {
      if ('text' in b) return `<p>${escapeHtml(b.text)}</p>`;
      if ('quote' in b) {
        const quote = escapeHtml(b.quote).replace(/\r?\n/g, '<br>');
        return `<blockquote style="margin:16px 0;padding:0 0 0 12px;border-left:2px solid #000">${quote}</blockquote>`;
      }
      const href = escapeHtml(b.link);
      return (
        `<p><a href="${href}" style="display:inline-block;padding:10px 16px;background:#000;` +
        `color:#fff;text-decoration:none;font-weight:600">${escapeHtml(b.label)}</a></p>` +
        `<p style="word-break:break-all">${href}</p>`
      );
    })
    .join('\n');
  const html =
    `<!doctype html><html lang="${language}"><body style="font-family:Arial,sans-serif;` +
    `font-size:15px;line-height:1.5;color:#000;background:#fff;max-width:560px">\n${body}\n</body></html>`;
  return { to, subject: line(subject), text: `${text}\n`, html };
}

/** Times in emails use Western Indonesia Time, the default company timezone. */
function formatTime(at: Date, language: Language): string {
  const f = new Intl.DateTimeFormat(language === 'id' ? 'id-ID' : 'en-GB', {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: 'Asia/Jakarta',
  });
  return `${f.format(at)} WIB`;
}

export function invitationMessage(input: {
  to: string;
  language: Language;
  tenantName: string;
  inviterName: string;
  note: string | null;
  link: string;
  expiresAt: Date;
}): MailMessage {
  const { language } = input;
  const vars = { tenant: line(input.tenantName), inviter: line(input.inviterName) };
  const t = (key: string, v: Record<string, string> = {}) =>
    translator.t(language, `mail.invitation.${key}`, { ...vars, ...v });
  return compose(input.to, language, t('subject'), [
    { text: t('intro') },
    ...(input.note ? [{ quote: input.note }] : []),
    { link: input.link, label: t('button') },
    { text: t('expiry', { expires: formatTime(input.expiresAt, language) }) },
    { text: t('ignore') },
  ]);
}

/**
 * FR-IAM-03: Owners learn when someone gains or loses an Owner or Administrator role, and so
 * does that person (`self`).
 */
export function privilegedRoleMessage(input: {
  to: string;
  language: Language;
  tenantName: string;
  subjectName: string;
  role: 'TO' | 'TA';
  change: 'added' | 'removed';
  self: boolean;
}): MailMessage {
  const { language } = input;
  const vars = {
    tenant: line(input.tenantName),
    subject: line(input.subjectName),
    role: translator.t(language, `roles.${input.role}`),
  };
  const section = input.self ? 'ownRole' : 'privilegedRole';
  const t = (key: string) => translator.t(language, `mail.${section}.${key}`, vars);
  return compose(input.to, language, t('title'), [
    { text: t(input.change) },
    { text: t('advice') },
  ]);
}

/** FR-IAM-09. */
export function passwordResetMessage(input: {
  to: string;
  language: Language;
  link: string;
  expiresAt: Date;
}): MailMessage {
  const { language } = input;
  const t = (key: string, vars: Record<string, string> = {}) =>
    translator.t(language, `mail.passwordReset.${key}`, vars);
  return compose(input.to, language, t('subject'), [
    { text: t('intro') },
    { link: input.link, label: t('button') },
    { text: t('expiry', { expires: formatTime(input.expiresAt, language) }) },
    { text: t('secondFactor') },
    { text: t('ignore') },
  ]);
}

/** What people are told about their own account (FR-NOTIF-06, MFA-08, MFA-09). */
export const SECURITY_NOTICES = [
  'password_changed',
  'password_reset',
  'factor_enrolled',
  'factor_replaced',
  'recovery_used',
  'recovery_renewed',
  'recovery_locked',
  'email_changed',
] as const;
export type SecurityNotice = (typeof SECURITY_NOTICES)[number];

/** The ones Owners are told about too (PRD NOTIF-06, MFA-09). */
export const OWNER_NOTICES = [
  'password_changed',
  'password_reset',
  'factor_replaced',
  'recovery_used',
  'recovery_locked',
  'email_changed',
] as const satisfies readonly SecurityNotice[];
export type OwnerNotice = (typeof OWNER_NOTICES)[number];
export const isOwnerNotice = (n: SecurityNotice): n is OwnerNotice =>
  (OWNER_NOTICES as readonly SecurityNotice[]).includes(n);

/**
 * To the person. No link: a security email with a link looks like the phishing it warns of.
 * `former`: to an address the account had before. It cannot reset the password any more, so it
 * gets other advice.
 */
export function securityMessage(input: {
  to: string;
  language: Language;
  notice: SecurityNotice;
  occurredAt: Date;
  former?: boolean;
}): MailMessage {
  const { language, notice, former = false } = input;
  const at = formatTime(input.occurredAt, language);
  const t = (key: string) => translator.t(language, `mail.security.${key}`, { at });
  const text = former && notice === 'email_changed' ? 'former_changed' : `${notice}.text`;
  return compose(input.to, language, t(`${notice}.title`), [
    { text: t(text) },
    ...(former && notice !== 'email_changed' ? [{ text: t('former_reason') }] : []),
    { text: t(former ? 'former_advice' : 'advice') },
  ]);
}

/** FR-ORG-04: the Owners learn that their tenant was suspended or works again. */
export function tenantStatusMessage(input: {
  to: string;
  language: Language;
  tenantName: string;
  change: 'suspended' | 'reactivated';
  occurredAt: Date;
}): MailMessage {
  const { language } = input;
  const vars = { tenant: line(input.tenantName), at: formatTime(input.occurredAt, language) };
  const t = (key: string) =>
    translator.t(language, `mail.tenantStatus.${input.change}.${key}`, vars);
  return compose(input.to, language, t('title'), [{ text: t('text') }, { text: t('advice') }]);
}

/** To an Owner, about somebody in their tenant. Never names the person's other tenants. */
export function memberSecurityMessage(input: {
  to: string;
  language: Language;
  tenantName: string;
  subjectName: string;
  subjectEmail: string;
  notice: OwnerNotice;
  occurredAt: Date;
}): MailMessage {
  const { language } = input;
  const vars = {
    tenant: line(input.tenantName),
    subject: line(input.subjectName),
    email: input.subjectEmail,
    at: formatTime(input.occurredAt, language),
  };
  const t = (key: string) => translator.t(language, `mail.memberSecurity.${key}`, vars);
  return compose(input.to, language, t('title'), [
    { text: t(input.notice) },
    { text: t('advice') },
  ]);
}
