import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadConfig, type Config } from '../src/config.js';
import { createPool, type Pool } from '../src/db.js';

export interface TestCtx {
  app: FastifyInstance;
  pool: Pool;
  config: Config;
}

export async function makeApp(overrides: Partial<Config> = {}): Promise<TestCtx> {
  const url = process.env.TEST_DATABASE_URL!;
  const config = {
    ...loadConfig({ ...process.env, DATABASE_URL: url }),
    allowSignup: true,
    authRateLimitMax: 1000,
    ...overrides,
  };
  const pool = createPool(config.databaseUrl);
  const app = await buildApp({ config, pool });
  await app.ready();
  return { app, pool, config };
}

export async function closeApp(ctx: TestCtx) {
  await ctx.app.close();
  await ctx.pool.end();
}

/** Signs up a user and returns the Cookie header value for later requests. */
export async function register(ctx: TestCtx, email: string, password = 'password123') {
  const res = await ctx.app.inject({
    method: 'POST',
    url: '/api/auth/signup',
    payload: { email, password },
  });
  if (res.statusCode !== 201) throw new Error(`signup failed: ${res.body}`);
  const c = res.cookies.find((x) => x.name === 'sbi_session')!;
  return { cookie: `sbi_session=${c.value}`, userId: res.json().user.id as string };
}

export async function resetDb(pool: Pool) {
  await pool.query(
    'TRUNCATE processing_jobs, item_tags, item_collections, tags, collections, content_items, sessions, users RESTART IDENTITY CASCADE',
  );
}
