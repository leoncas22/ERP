import type { Writable } from 'node:stream';
import { runOnce } from 'graphile-worker';
import { type Kysely, sql } from 'kysely';
import { expect, vi } from 'vitest';
import { JOB_SCHEMA } from '../../src/db/job-schema.js';
import type { Database } from '../../src/db/schema.js';
import type { JobDefinition } from '../../src/jobs/define.js';
import { buildTaskList, graphileLogger } from '../../src/jobs/runtime.js';
import { createLogger } from '../../src/kernel/logging.js';
import { MailDeliveryError, type MailMessage } from '../../src/notifications/mail.js';

export const TEST_BASE_URL = 'https://erp.example.test';

/**
 * The real worker with an in-memory mail transport. `work()` runs every waiting job of the
 * given kinds in this database, then returns.
 */
export function mailbox(opts: {
  runtimeUrl: string;
  runtime: Kysely<Database>;
  admin: Kysely<Database>;
  stream: Writable;
  jobs: readonly JobDefinition[];
}) {
  const outbox: MailMessage[] = [];
  const box = {
    /** Simulates an SMTP server that cannot be reached. */
    down: false,
    onSend: undefined as ((m: MailMessage) => Promise<void>) | undefined,
    to: (email: string) => outbox.filter((m) => m.to === email),
    /** The token of the link to `path` in an email. */
    token(m: MailMessage | undefined, path: 'invitation' | 'password-reset'): string {
      const link = new RegExp(`${TEST_BASE_URL.replaceAll('.', '\\.')}/${path}#([\\w-]{43})`);
      const t = link.exec(m?.text ?? '')?.[1];
      if (!t) throw new Error(`no ${path} link in the email`);
      return t;
    },
    async work(): Promise<void> {
      const log = createLogger({ level: 'debug' }, opts.stream);
      await runOnce({
        connectionString: opts.runtimeUrl,
        schema: JOB_SCHEMA,
        noHandleSignals: true,
        logger: graphileLogger(log),
        taskList: buildTaskList(opts.jobs, {
          db: opts.runtime,
          logger: log,
          effects: { mail, baseUrl: TEST_BASE_URL },
        }),
      });
      // A failure is recorded without being awaited: wait until nothing is locked any more.
      const names = opts.jobs.map((j) => j.name);
      await vi.waitFor(async () => {
        const r = await sql<{ n: number }>`
          select count(*)::int as n from ${sql.id(JOB_SCHEMA)}.jobs
          where task_identifier = any(${names}) and locked_at is not null`.execute(opts.admin);
        expect(r.rows[0]!.n).toBe(0);
      });
    },
  };
  const mail = {
    async send(m: MailMessage) {
      if (box.down) throw new MailDeliveryError('ECONNECTION');
      await box.onSend?.(m);
      outbox.push(m);
    },
  };
  return box;
}
