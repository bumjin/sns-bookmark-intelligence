import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeApp, makeApp, register, resetDb, type TestCtx } from './helpers.js';

let ctx: TestCtx;
beforeAll(async () => {
  ctx = await makeApp();
});
afterAll(() => closeApp(ctx));
beforeEach(() => resetDb(ctx.pool));

const post = (url: string, payload: unknown, cookie?: string) =>
  ctx.app.inject({ method: 'POST', url, payload: payload as object, headers: cookie ? { cookie } : {} });

describe('auth', () => {
  it('signup -> me -> logout -> me fails', async () => {
    const { cookie } = await register(ctx, 'me@example.com');
    const me = await ctx.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } });
    expect(me.statusCode).toBe(200);
    expect(me.json().user.email).toBe('me@example.com');

    await post('/api/auth/logout', {}, cookie);
    const after = await ctx.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } });
    expect(after.statusCode).toBe(401);
  });

  it('login works and sets httpOnly SameSite=Lax cookie', async () => {
    await register(ctx, 'a@example.com', 'password123');
    const res = await post('/api/auth/login', { email: 'A@Example.com', password: 'password123' });
    expect(res.statusCode).toBe(200);
    const c = res.cookies.find((x) => x.name === 'sbi_session')!;
    expect(c.httpOnly).toBe(true);
    expect(String(c.sameSite).toLowerCase()).toBe('lax');
  });

  it('rejects wrong password and unknown user with the same error', async () => {
    await register(ctx, 'a@example.com');
    const bad = await post('/api/auth/login', { email: 'a@example.com', password: 'wrongwrong' });
    const unknown = await post('/api/auth/login', { email: 'x@example.com', password: 'wrongwrong' });
    expect(bad.statusCode).toBe(401);
    expect(unknown.statusCode).toBe(401);
    expect(bad.json()).toEqual(unknown.json());
  });

  it('rejects expired sessions', async () => {
    const { cookie } = await register(ctx, 'a@example.com');
    await ctx.pool.query("UPDATE sessions SET expires_at = now() - interval '1 minute'");
    const me = await ctx.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } });
    expect(me.statusCode).toBe(401);
  });

  it('slides expiry for sessions unused for over a day', async () => {
    const { cookie } = await register(ctx, 'a@example.com');
    await ctx.pool.query(
      "UPDATE sessions SET last_used_at = now() - interval '2 days', expires_at = now() + interval '1 day'",
    );
    const me = await ctx.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } });
    expect(me.statusCode).toBe(200);
    const r = await ctx.pool.query("SELECT expires_at > now() + interval '10 days' AS ok FROM sessions");
    expect(r.rows[0].ok).toBe(true);
  });

  it('blocks signup when disabled', async () => {
    const closed = await makeApp({ allowSignup: false });
    const res = await closed.app.inject({
      method: 'POST',
      url: '/api/auth/signup',
      payload: { email: 'a@example.com', password: 'password123' },
    });
    expect(res.statusCode).toBe(403);
    await closeApp(closed);
  });

  it('rejects duplicate email and weak password', async () => {
    await register(ctx, 'a@example.com');
    expect((await post('/api/auth/signup', { email: 'A@example.com', password: 'password123' })).statusCode).toBe(409);
    expect((await post('/api/auth/signup', { email: 'b@example.com', password: 'short' })).statusCode).toBe(400);
  });

  it('never stores the plaintext password and hashes session tokens', async () => {
    const { cookie } = await register(ctx, 'a@example.com', 'my-secret-pass');
    const u = await ctx.pool.query('SELECT password_hash FROM users');
    expect(u.rows[0].password_hash).toMatch(/^\$argon2id\$/);
    expect(u.rows[0].password_hash).not.toContain('my-secret-pass');
    const token = cookie.split('=')[1];
    const s = await ctx.pool.query('SELECT token_hash FROM sessions');
    expect(s.rows[0].token_hash).not.toBe(token);
  });

  it('rate limits login attempts', async () => {
    const limited = await makeApp({ authRateLimitMax: 3 });
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) {
      const r = await limited.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: 'a@example.com', password: 'wrongwrong' },
      });
      codes.push(r.statusCode);
    }
    expect(codes.slice(0, 3)).toEqual([401, 401, 401]);
    expect(codes[4]).toBe(429);
    await closeApp(limited);
  });
});
