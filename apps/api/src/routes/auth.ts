import argon2 from 'argon2';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { currentUser, requireAuth, setSessionCookie } from '../auth/plugin.js';
import { createSession, deleteSession, SESSION_COOKIE } from '../auth/session.js';
import { ApiError, parse } from '../errors.js';

const credentials = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(8).max(200),
});
const signupBody = credentials.extend({ displayName: z.string().trim().max(100).optional() });

const ARGON_OPTS = { type: argon2.argon2id } as const;
// Used to equalize timing when the account does not exist.
const DUMMY_HASH = await argon2.hash('dummy-password-for-timing', ARGON_OPTS);

export async function authRoutes(app: FastifyInstance) {
  const { pool, config } = app.deps;
  const limit = { rateLimit: { max: config.authRateLimitMax, timeWindow: '1 minute' } };

  app.post('/api/auth/signup', { config: limit }, async (req, reply) => {
    if (!config.allowSignup) throw new ApiError(403, 'SIGNUP_DISABLED', 'Signup is disabled');
    const body = parse(signupBody, req.body);
    const hash = await argon2.hash(body.password, ARGON_OPTS);
    let user;
    try {
      const r = await pool.query(
        'INSERT INTO users (email, password_hash, display_name) VALUES ($1,$2,$3) RETURNING id, email, display_name',
        [body.email, hash, body.displayName ?? null],
      );
      user = r.rows[0];
    } catch (e) {
      if ((e as { code?: string }).code === '23505') {
        throw new ApiError(409, 'EMAIL_TAKEN', 'Email already registered');
      }
      throw e;
    }
    const s = await createSession(pool, user.id, config.sessionTtlDays);
    setSessionCookie(reply, s.token, s.expiresAt, config.cookieSecure);
    return reply
      .code(201)
      .send({ user: { id: user.id, email: user.email, displayName: user.display_name } });
  });

  app.post('/api/auth/login', { config: limit }, async (req, reply) => {
    const body = parse(credentials, req.body);
    const r = await pool.query(
      'SELECT id, email, display_name, password_hash FROM users WHERE lower(email) = $1',
      [body.email],
    );
    const row = r.rows[0];
    const ok = await argon2.verify(row?.password_hash ?? DUMMY_HASH, body.password);
    if (!row || !ok) throw new ApiError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    const s = await createSession(pool, row.id, config.sessionTtlDays);
    setSessionCookie(reply, s.token, s.expiresAt, config.cookieSecure);
    return { user: { id: row.id, email: row.email, displayName: row.display_name } };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const token = req.cookies[SESSION_COOKIE];
    if (token) await deleteSession(pool, token);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/api/auth/me', { preHandler: requireAuth }, async (req) => ({
    user: currentUser(req),
  }));

  app.get('/api/auth/config', async () => ({ allowSignup: config.allowSignup }));
}
