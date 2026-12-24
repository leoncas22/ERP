/** Outgoing email port (08 §13). Implementations: SMTP (smtp.ts) and an in-memory test double. */
export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface MailTransport {
  send(message: MailMessage): Promise<void>;
}

/**
 * A failed delivery. Carries machine codes only: server replies can quote the message or the
 * address, and this error reaches the logs and the job table.
 */
export class MailDeliveryError extends Error {
  constructor(code: string, responseCode?: number) {
    super(`email delivery failed: ${code}${responseCode ? ` (${responseCode})` : ''}`);
    this.name = 'MailDeliveryError';
  }
}
