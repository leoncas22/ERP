import { z } from 'zod';
import { emailChanged } from '../iam/email-change.js';
import { identityEmail } from '../iam/identity-mail.js';
import {
  notificationSend,
  ownersSecurityNotice,
  tenantStatusNotice,
} from '../iam/notification-job.js';
import { defineSystemJob, type JobDefinition } from './define.js';

/**
 * Jobs the production worker runs. Business modules register their jobs here as they arrive.
 *
 * `system.ping` is an operational probe: enqueue it to prove the queue, the worker and its
 * logging work end to end. It touches no tenant data.
 */
export const systemPing = defineSystemJob({
  name: 'system.ping',
  data: z.object({}).strict(),
  maxAttempts: 1,
  run: (ctx) => {
    ctx.logger.info({ actor: ctx.actor.id }, 'job: pong');
    return Promise.resolve();
  },
});

export const PRODUCTION_JOBS: readonly JobDefinition[] = [
  systemPing,
  notificationSend,
  ownersSecurityNotice,
  tenantStatusNotice,
  identityEmail,
  emailChanged,
];
