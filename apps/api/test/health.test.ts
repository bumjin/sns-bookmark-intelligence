import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeApp, makeApp, type TestCtx } from './helpers.js';

let ctx: TestCtx;
beforeAll(async () => {
  ctx = await makeApp();
});
afterAll(() => closeApp(ctx));

describe('GET /health', () => {
  it('reports db ok', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', db: 'ok' });
  });
});
