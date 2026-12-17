import Fastify, { type FastifyInstance } from 'fastify';
import type { AppConfig } from './config.js';
import type { DatabaseProbe } from './db.js';
import { healthRoutes } from './routes/health.js';

export interface AppDeps {
  config: Pick<AppConfig, 'logLevel' | 'version'>;
  probe: DatabaseProbe;
  /** Overrides the pino logger configuration (tests pass `false`). */
  logger?: boolean;
}

export function buildApp(deps: AppDeps): FastifyInstance {
  const app = Fastify({
    logger:
      deps.logger === false
        ? false
        : {
            level: deps.config.logLevel,
            // Defense in depth: credentials and cookies must never reach logs (PRD audit/log rules).
            redact: {
              paths: [
                'req.headers.authorization',
                'req.headers.cookie',
                'res.headers["set-cookie"]',
              ],
              censor: '[REDACTED]',
            },
          },
    trustProxy: false,
  });

  void app.register(
    (api, _opts, done) => {
      healthRoutes(api, { version: deps.config.version, probe: deps.probe });
      done();
    },
    { prefix: '/api/v1' },
  );

  app.setNotFoundHandler((_req, reply) => {
    void reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Resource not found' } });
  });

  app.setErrorHandler((err: unknown, req, reply) => {
    req.log.error({ err }, 'unhandled error');
    const e = err instanceof Error ? (err as Error & { statusCode?: unknown }) : undefined;
    const status =
      typeof e?.statusCode === 'number' && e.statusCode >= 400 && e.statusCode < 600
        ? e.statusCode
        : 500;
    // Client errors (4xx) carry Fastify's own message (e.g. malformed JSON); 5xx never leak details.
    void reply.code(status).send({
      error: {
        code: status >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR',
        message: status >= 500 || !e ? 'Internal server error' : e.message,
      },
    });
  });

  return app;
}
