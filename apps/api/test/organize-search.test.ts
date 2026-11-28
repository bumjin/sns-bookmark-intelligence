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

const call = (method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, c: string, payload?: object) =>
  ctx.app.inject({ method, url, headers: { cookie: c }, payload });
const save = async (c: string, url: string, title?: string) =>
  (await call('POST', '/api/items', c, { url, title })).json().item as { id: string };

describe('collections', () => {
  it('supports CRUD, duplicates and multiple collections per item', async () => {
    const a = (await call('POST', '/api/collections', cookie, { name: 'AI' })).json().collection;
    const b = (await call('POST', '/api/collections', cookie, { name: 'MCP' })).json().collection;
    expect((await call('POST', '/api/collections', cookie, { name: 'ai' })).statusCode).toBe(409);

    const item = await save(cookie, 'https://example.com/1');
    await call('PUT', `/api/items/${item.id}/collections/${a.id}`, cookie);
    const r = await call('PUT', `/api/items/${item.id}/collections/${b.id}`, cookie);
    expect(r.json().item.collectionIds.sort()).toEqual([a.id, b.id].sort());
    await call('PUT', `/api/items/${item.id}/collections/${b.id}`, cookie); // idempotent

    const listed = (await call('GET', `/api/items?collectionId=${a.id}`, cookie)).json().items;
    expect(listed).toHaveLength(1);
    const cols = (await call('GET', '/api/collections', cookie)).json().collections;
    expect(cols.map((c: { itemCount: number }) => c.itemCount)).toEqual([1, 1]);

    await call('DELETE', `/api/items/${item.id}/collections/${a.id}`, cookie);
    expect((await call('GET', `/api/items/${item.id}`, cookie)).json().item.collectionIds).toEqual([b.id]);

    const p = await call('PATCH', `/api/collections/${a.id}`, cookie, { name: 'AI Agent' });
    expect(p.json().collection.name).toBe('AI Agent');
    expect((await call('DELETE', `/api/collections/${b.id}`, cookie)).statusCode).toBe(204);
    expect((await call('GET', `/api/items/${item.id}`, cookie)).json().item.collectionIds).toEqual([]);
  });

  it("forbids using another user's collection or item", async () => {
    const col = (await call('POST', '/api/collections', other, { name: 'Private' })).json().collection;
    const mine = await save(cookie, 'https://example.com/m');
    const theirs = await save(other, 'https://example.com/t');
    expect((await call('PUT', `/api/items/${mine.id}/collections/${col.id}`, cookie)).statusCode).toBe(404);
    expect((await call('PUT', `/api/items/${theirs.id}/collections/${col.id}`, cookie)).statusCode).toBe(404);
    expect((await call('PATCH', `/api/collections/${col.id}`, cookie, { name: 'x' })).statusCode).toBe(404);
    expect((await call('DELETE', `/api/collections/${col.id}`, cookie)).statusCode).toBe(404);
    expect((await call('GET', '/api/collections', cookie)).json().collections).toEqual([]);
    expect((await call('GET', `/api/items?collectionId=${col.id}`, cookie)).json().items).toEqual([]);
  });
});

describe('tags', () => {
  it('normalizes names so duplicates collapse', async () => {
    const item = await save(cookie, 'https://example.com/1');
    await call('POST', `/api/items/${item.id}/tags`, cookie, { name: 'Claude Code' });
    await call('POST', `/api/items/${item.id}/tags`, cookie, { name: '#claude   code' });
    const r = await call('POST', `/api/items/${item.id}/tags`, cookie, { name: 'MCP' });
    expect(r.json().item.tags.map((t: { name: string }) => t.name).sort()).toEqual(['Claude Code', 'MCP']);
    const count = await ctx.pool.query('SELECT count(*)::int AS n FROM tags');
    expect(count.rows[0].n).toBe(2);
    const src = await ctx.pool.query("SELECT DISTINCT source FROM item_tags");
    expect(src.rows).toEqual([{ source: 'USER' }]);
  });

  it('filters by tag, lists with counts, removes', async () => {
    const a = await save(cookie, 'https://example.com/a');
    await save(cookie, 'https://example.com/b');
    const t = (await call('POST', `/api/items/${a.id}/tags`, cookie, { name: 'ai' })).json().item.tags[0];
    expect((await call('GET', `/api/items?tagId=${t.id}`, cookie)).json().items).toHaveLength(1);
    const tags = (await call('GET', '/api/tags?q=A', cookie)).json().tags;
    expect(tags).toEqual([{ id: t.id, name: 'ai', itemCount: 1 }]);
    await call('DELETE', `/api/items/${a.id}/tags/${t.id}`, cookie);
    expect((await call('GET', `/api/items/${a.id}`, cookie)).json().item.tags).toEqual([]);
  });

  it("does not allow another user's tag or item", async () => {
    const theirs = await save(other, 'https://example.com/t');
    const tag = (await call('POST', '/api/tags', other, { name: 'secret' })).json().tag;
    expect((await call('POST', `/api/items/${theirs.id}/tags`, cookie, { name: 'x' })).statusCode).toBe(404);
    expect((await call('DELETE', `/api/tags/${tag.id}`, cookie)).statusCode).toBe(404);
    expect((await call('GET', '/api/tags', cookie)).json().tags).toEqual([]);
    // same name for different users is independent
    expect((await call('POST', '/api/tags', cookie, { name: 'secret' })).statusCode).toBe(201);
  });

  it('rejects empty or overlong tags', async () => {
    expect((await call('POST', '/api/tags', cookie, { name: '  # ' })).statusCode).toBe(400);
    expect((await call('POST', '/api/tags', cookie, { name: 'x'.repeat(60) })).statusCode).toBe(400);
  });
});

describe('search', () => {
  const setText = (id: string, raw: string, author = 'someone') =>
    ctx.pool.query('UPDATE content_items SET raw_text = $2, author_name = $3 WHERE id = $1', [id, raw, author]);

  it('finds English, Korean and partial matches', async () => {
    const a = await save(cookie, 'https://example.com/a', 'Claude Code로 MCP 서버 연결하기');
    const b = await save(cookie, 'https://example.com/b', 'Kubernetes basics');
    await setText(b.id, 'Pods and deployments');

    const ids = async (q: string) =>
      (await call('GET', `/api/search?q=${encodeURIComponent(q)}`, cookie)).json().items.map((i: { id: string }) => i.id);
    expect(await ids('Claude MCP')).toEqual([a.id]);
    expect(await ids('mcp')).toEqual([a.id]);
    expect(await ids('서버')).toEqual([a.id]);
    expect(await ids('kube')).toEqual([b.id]);
    expect(await ids('deployments')).toEqual([b.id]);
    expect(await ids('nonexistent')).toEqual([]);
    expect(await ids('!!!')).toEqual([]);
  });

  it('searches memo, author and tags', async () => {
    const a = await save(cookie, 'https://example.com/a');
    await call('PATCH', `/api/items/${a.id}`, cookie, { memo: 'remember the zebra trick' });
    await setText(a.id, '', 'Alice Wonder');
    await call('POST', `/api/items/${a.id}/tags`, cookie, { name: 'agents' });
    for (const q of ['zebra', 'alice', 'agents']) {
      const r = await call('GET', `/api/search?q=${q}`, cookie);
      expect(r.json().items.map((i: { id: string }) => i.id), q).toEqual([a.id]);
    }
  });

  it("never returns other users' items", async () => {
    await save(other, 'https://example.com/secret-zebra', 'zebra secret');
    const mine = await save(cookie, 'https://example.com/mine', 'zebra mine');
    const r = await call('GET', '/api/search?q=zebra', cookie);
    expect(r.json().items.map((i: { id: string }) => i.id)).toEqual([mine.id]);
  });

  it('applies filters and ranks title above body', async () => {
    const body = await save(cookie, 'https://example.com/body', 'Other');
    await setText(body.id, 'zebra zebra zebra');
    const title = await save(cookie, 'https://example.com/title', 'zebra');
    const r = await call('GET', '/api/search?q=zebra', cookie);
    expect(r.json().items.map((i: { id: string }) => i.id)).toEqual([title.id, body.id]);
    await call('PATCH', `/api/items/${title.id}`, cookie, { isArchived: true });
    const f = await call('GET', '/api/search?q=zebra&archived=false', cookie);
    expect(f.json().items.map((i: { id: string }) => i.id)).toEqual([body.id]);
  });

  it('handles LIKE wildcards and injection-like input safely', async () => {
    await save(cookie, 'https://example.com/a', '100% done');
    const r1 = await call('GET', `/api/search?q=${encodeURIComponent("'; DROP TABLE users; --")}`, cookie);
    expect(r1.statusCode).toBe(200);
    const r2 = await call('GET', `/api/search?q=${encodeURIComponent('%')}`, cookie);
    expect(r2.statusCode).toBe(200);
    expect((await ctx.pool.query('SELECT count(*)::int AS n FROM users')).rows[0].n).toBe(2);
  });

  it('uses the GIN indexes', async () => {
    const c = await ctx.pool.connect();
    try {
      await c.query('SET enable_seqscan = off');
      const tsv = await c.query(
        "EXPLAIN SELECT id FROM content_items WHERE search_vector @@ to_tsquery('simple','zebra:*')",
      );
      expect(tsv.rows.map((r) => r['QUERY PLAN']).join('\n')).toContain('content_items_search_vector_idx');
      const trgm = await c.query("EXPLAIN SELECT id FROM content_items WHERE search_text ILIKE '%zebra%'");
      expect(trgm.rows.map((r) => r['QUERY PLAN']).join('\n')).toContain('content_items_search_text_trgm_idx');
    } finally {
      c.release();
    }
  });
});
