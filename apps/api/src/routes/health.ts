import type { FastifyInstance } from 'fastify';
import type { DatabaseProbe } from '../db.js';

export interface HealthRouteOptions {
  version: string;
  probe: DatabaseProbe;
}

/**
 * Liveness (`/health`) never touches dependencies: it only says the process is serving.
 * Readiness (`/ready`) checks PostgreSQL and returns 503 when it cannot be reached.
 * Responses contain no connection details or error text; failures are logged server-side.
 */
export function healthRoutes(app: FastifyInstance, opts: HealthRouteOptions): void {
  app.get('/health', (_req, reply) => {
    void reply.header('cache-control', 'no-store');
    return {
      status: 'ok',
      service: 'stockwise-api',
      version: opts.version,
      uptimeSeconds: Math.round(process.uptime()),
      time: new Date().toISOString(),
    };
  });

  app.get('/ready', async (req, reply) => {
    const db = await opts.probe.check();
    void reply.header('cache-control', 'no-store');
    if (db.status === 'down') {
      req.log.warn({ reason: db.reason, err: db.error }, 'readiness: database unavailable');
      return reply.code(503).send({
        status: 'not_ready',
        checks: { database: { status: 'down', latencyMs: db.latencyMs } },
      });
    }
    return {
      status: 'ready',
      checks: { database: { status: 'up', latencyMs: db.latencyMs } },
    };
  });
}
