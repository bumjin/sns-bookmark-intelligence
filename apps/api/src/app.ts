import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Config } from './config.js';
import type { Pool } from './db.js';
import { registerErrorHandler } from './errors.js';
import { authRoutes } from './routes/auth.js';
import { itemRoutes } from './routes/items.js';
import { organizeRoutes } from './routes/organize.js';
import { searchRoutes } from './routes/search.js';

export interface AppDeps {
  config: Config;
  pool: Pool;
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({ logger: process.env.NODE_ENV !== 'test' });
  app.decorate('deps', deps);
  registerErrorHandler(app);
  await app.register(cookie);
  await app.register(rateLimit, { global: false });
  await app.register(authRoutes);
  await app.register(itemRoutes);
  await app.register(organizeRoutes);
  await app.register(searchRoutes);

  app.get('/health', async (_req, reply) => {
    try {
      await deps.pool.query('SELECT 1');
      return { status: 'ok', db: 'ok' };
    } catch {
      return reply.code(503).send({ status: 'error', db: 'down' });
    }
  });

  return app;
}

declare module 'fastify' {
  interface FastifyInstance {
    deps: AppDeps;
  }
}
