// End-to-end smoke test against a running stack (default: docker compose web on :3000).
// Usage: node scripts/smoke.mjs [baseUrl]
const base = process.argv[2] ?? 'http://localhost:3000';
let cookie = '';

async function call(method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  const data = res.status === 204 ? null : await res.json();
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${JSON.stringify(data)}`);
  return data;
}
const check = (cond, msg) => {
  if (!cond) throw new Error(`FAIL: ${msg}`);
  console.log(`ok - ${msg}`);
};

const email = `smoke-${Date.now()}@example.com`;
await call('POST', '/api/auth/signup', { email, password: 'smoke-password-1' });
check(cookie.startsWith('sbi_session='), 'signup sets session cookie');

const t0 = Date.now();
const saved = await call('POST', '/api/items', { text: 'share text https://twitter.com/jack/status/20?s=20' });
check(saved.created && saved.item.status === 'SAVED', `save returns SAVED immediately (${Date.now() - t0} ms)`);
const dup = await call('POST', '/api/items', { url: 'https://x.com/jack/status/20' });
check(!dup.created && dup.item.id === saved.item.id, 'duplicate URL form returns existing item');

let item;
for (let i = 0; i < 30; i++) {
  item = (await call('GET', `/api/items/${saved.item.id}`)).item;
  if (item.status === 'COMPLETED' || item.status === 'FAILED') break;
  await new Promise((r) => setTimeout(r, 1000));
}
check(item.status === 'COMPLETED', `worker completed item (title: ${JSON.stringify(item.title)})`);

const col = (await call('POST', '/api/collections', { name: `Smoke ${Date.now()}` })).collection;
await call('PUT', `/api/items/${item.id}/collections/${col.id}`);
await call('POST', `/api/items/${item.id}/tags`, { name: 'history' });
await call('PATCH', `/api/items/${item.id}`, { memo: 'zebra memo', isRead: true });
const byCol = await call('GET', `/api/items?collectionId=${col.id}`);
check(byCol.items.length === 1, 'collection filter returns the item');

const s1 = await call('GET', '/api/search?q=twttr');
check(s1.items.some((i) => i.id === item.id), 'search by title finds the item');
const s2 = await call('GET', '/api/search?q=zebra');
check(s2.items.some((i) => i.id === item.id), 'search by memo finds the item');

await call('POST', '/api/auth/logout');
cookie = '';
const unauth = await fetch(`${base}/api/items`);
check(unauth.status === 401, 'logged-out request is rejected');
console.log('SMOKE PASSED');
