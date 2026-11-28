import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeApp, makeApp, register, resetDb, type TestCtx } from './helpers.js';

let ctx: TestCtx;
let cookie: string;
let other: string;

beforeAll(async () => {
  ctx = await makeApp();
});
afterAll(() => closeApp(ctx));
beforeEach(async () => {
  await resetDb(ctx.pool);
  cookie = (await register(ctx, 'me@example.com')).cookie;
  other = (await register(ctx, 'other@example.com')).cookie;
});

const call = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, c: string, payload?: object) =>
  ctx.app.inject({ method, url, headers: { cookie: c }, payload });

describe('POST /api/items', () => {
  it('requires auth', async () => {
    const res = await ctx.app.inject({ method: 'POST', url: '/api/items', payload: { url: 'https://a.com' } });
    expect(res.statusCode).toBe(401);
  });

  it('saves immediately as SAVED and enqueues a job', async () => {
    const res = await call('POST', '/api/items', cookie, { url: 'https://twitter.com/foo/status/42?s=20' });
    expect(res.statusCode).toBe(201);
    const { item, created } = res.json();
    expect(created).toBe(true);
    expect(item.status).toBe('SAVED');
    expect(item.sourceType).toBe('X');
    expect(item.canonicalUrl).toBe('https://x.com/foo/status/42');
    const jobs = await ctx.pool.query('SELECT job_type, status FROM processing_jobs');
    expect(jobs.rows).toEqual([{ job_type: 'EXTRACT_CONTENT', status: 'PENDING' }]);
  });

  it('extracts URL from share text', async () => {
    const res = await call('POST', '/api/items', cookie, { text: 'look https://example.com/a?utm_source=x' });
    expect(res.statusCode).toBe(201);
    expect(res.json().item.canonicalUrl).toBe('https://example.com/a');
  });

  it('returns the same item for duplicates (different URL forms)', async () => {
    const a = await call('POST', '/api/items', cookie, { url: 'https://twitter.com/foo/status/42?s=20' });
    const b = await call('POST', '/api/items', cookie, { url: 'https://x.com/foo/status/42' });
    const c = await call('POST', '/api/items', cookie, { url: 'https://x.com/i/status/42' });
    expect(b.statusCode).toBe(200);
    expect(b.json().created).toBe(false);
    expect(c.json().item.id).toBe(a.json().item.id);
    expect(b.json().item.id).toBe(a.json().item.id);
    const n = await ctx.pool.query('SELECT count(*)::int AS n FROM content_items');
    expect(n.rows[0].n).toBe(1);
  });

  it('handles concurrent duplicate saves', async () => {
    const rs = await Promise.all(
      Array.from({ length: 5 }, () => call('POST', '/api/items', cookie, { url: 'https://example.com/race' })),
    );
    expect(rs.every((r) => r.statusCode === 200 || r.statusCode === 201)).toBe(true);
    expect(new Set(rs.map((r) => r.json().item.id)).size).toBe(1);
    expect((await ctx.pool.query('SELECT count(*)::int AS n FROM processing_jobs')).rows[0].n).toBe(1);
  });

  it('allows the same URL for different users', async () => {
    await call('POST', '/api/items', cookie, { url: 'https://example.com/x' });
    const r = await call('POST', '/api/items', other, { url: 'https://example.com/x' });
    expect(r.statusCode).toBe(201);
  });

  it('rejects invalid input', async () => {
    expect((await call('POST', '/api/items', cookie, { url: 'not a url' })).statusCode).toBe(400);
    expect((await call('POST', '/api/items', cookie, { url: 'ftp://a.com/x' })).statusCode).toBe(400);
    expect((await call('POST', '/api/items', cookie, {})).statusCode).toBe(400);
  });

  it('rolls back the item when job creation fails', async () => {
    await ctx.pool.query('ALTER TABLE processing_jobs RENAME TO processing_jobs_x');
    try {
      const r = await call('POST', '/api/items', cookie, { url: 'https://example.com/rollback' });
      expect(r.statusCode).toBe(500);
    } finally {
      await ctx.pool.query('ALTER TABLE processing_jobs_x RENAME TO processing_jobs');
    }
    expect((await ctx.pool.query('SELECT count(*)::int AS n FROM content_items')).rows[0].n).toBe(0);
  });
});

describe('ownership', () => {
  it('returns 404 for other users items on every operation', async () => {
    const id = (await call('POST', '/api/items', cookie, { url: 'https://example.com/private' })).json().item.id;
    expect((await call('GET', `/api/items/${id}`, other)).statusCode).toBe(404);
    expect((await call('PATCH', `/api/items/${id}`, other, { memo: 'x' })).statusCode).toBe(404);
    expect((await call('POST', `/api/items/${id}/retry`, other)).statusCode).toBe(404);
    expect((await call('DELETE', `/api/items/${id}`, other)).statusCode).toBe(404);
    const list = await call('GET', '/api/items', other);
    expect(list.json().items).toEqual([]);
    expect((await call('GET', `/api/items/${id}`, cookie)).statusCode).toBe(200);
  });
});

describe('list / patch / delete / retry', () => {
  it('paginates with a cursor without duplicates or gaps', async () => {
    for (let i = 0; i < 7; i++) await call('POST', '/api/items', cookie, { url: `https://example.com/p${i}` });
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 5; page++) {
      const url: string = `/api/items?limit=3${cursor ? `&cursor=${cursor}` : ''}`;
      const res = await call('GET', url, cookie);
      const body = res.json();
      seen.push(...body.items.map((i: { id: string }) => i.id));
      cursor = body.nextCursor;
      if (!cursor) break;
    }
    expect(seen).toHaveLength(7);
    expect(new Set(seen).size).toBe(7);
  });

  it('patches memo/read/archive/rating and filters', async () => {
    const id = (await call('POST', '/api/items', cookie, { url: 'https://example.com/a' })).json().item.id;
    await call('POST', '/api/items', cookie, { url: 'https://example.com/b' });
    const p = await call('PATCH', `/api/items/${id}`, cookie, { memo: 'hello', isRead: true, rating: 4 });
    expect(p.json().item).toMatchObject({ memo: 'hello', isRead: true, rating: 4 });
    expect((await call('PATCH', `/api/items/${id}`, cookie, { rating: 9 })).statusCode).toBe(400);
    expect((await call('PATCH', `/api/items/${id}`, cookie, {})).statusCode).toBe(400);

    expect((await call('GET', '/api/items?read=true', cookie)).json().items).toHaveLength(1);
    await call('PATCH', `/api/items/${id}`, cookie, { isArchived: true });
    expect((await call('GET', '/api/items', cookie)).json().items).toHaveLength(1);
    expect((await call('GET', '/api/items?archived=true', cookie)).json().items).toHaveLength(1);
    expect((await call('GET', '/api/items?archived=all', cookie)).json().items).toHaveLength(2);
  });

  it('deletes an item and its jobs', async () => {
    const id = (await call('POST', '/api/items', cookie, { url: 'https://example.com/d' })).json().item.id;
    expect((await call('DELETE', `/api/items/${id}`, cookie)).statusCode).toBe(204);
    expect((await ctx.pool.query('SELECT count(*)::int AS n FROM processing_jobs')).rows[0].n).toBe(0);
  });

  it('retry resets status and enqueues exactly one active job', async () => {
    const id = (await call('POST', '/api/items', cookie, { url: 'https://example.com/r' })).json().item.id;
    await ctx.pool.query("UPDATE processing_jobs SET status = 'FAILED'");
    await ctx.pool.query("UPDATE content_items SET status = 'FAILED', error_message = 'boom'");
    const r = await call('POST', `/api/items/${id}/retry`, cookie);
    expect(r.json().item).toMatchObject({ status: 'SAVED', errorMessage: null });
    await call('POST', `/api/items/${id}/retry`, cookie);
    const active = await ctx.pool.query("SELECT count(*)::int AS n FROM processing_jobs WHERE status = 'PENDING'");
    expect(active.rows[0].n).toBe(1);
  });
});

describe('resolved short links', () => {
  it('re-sharing a short link the worker already resolved returns the existing item', async () => {
    const short = 'https://www.threads.com/share/_0gKOrTMj';
    const id = (await call('POST', '/api/items', cookie, { url: short })).json().item.id;
    // what the worker writes after following the short link
    await ctx.pool.query(
      `UPDATE content_items SET canonical_url = 'https://threads.com/@u/post/ABC', source_id = 'ABC',
              metadata = jsonb_build_object('aliases', jsonb_build_array(canonical_url)) WHERE id = $1`,
      [id],
    );
    const again = await call('POST', '/api/items', cookie, { url: short });
    expect(again.json()).toMatchObject({ created: false, item: { id } });
    const byPost = await call('POST', '/api/items', cookie, { url: 'https://www.threads.net/@u/post/ABC' });
    expect(byPost.json()).toMatchObject({ created: false, item: { id } });
  });
});
