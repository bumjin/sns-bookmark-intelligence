import type { FastifyReply, FastifyRequest } from 'fastify';
import { ApiError } from '../errors.js';
import { resolveSession, SESSION_COOKIE, type AuthUser } from './session.js';

declare module 'fastify' {
  interface FastifyRequest {
    user?: AuthUser;
    sessionToken?: string;
  }
}

export function setSessionCookie(
  reply: FastifyReply,
  token: string,
  expiresAt: Date,
  secure: boolean,
) {
  reply.setCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    path: '/',
    expires: expiresAt,
  });
}

/** preHandler: requires a valid session and sets req.user. */
export async function requireAuth(req: FastifyRequest, reply: FastifyReply) {
  const token = req.cookies[SESSION_COOKIE];
  if (!token) throw new ApiError(401, 'UNAUTHENTICATED', 'Login required');
  const { pool, config } = req.server.deps;
  const s = await resolveSession(pool, token, config.sessionTtlDays);
  if (!s) throw new ApiError(401, 'UNAUTHENTICATED', 'Session expired or invalid');
  req.user = s.user;
  req.sessionToken = token;
  if (s.renewed) setSessionCookie(reply, token, s.expiresAt, config.cookieSecure);
}

export function currentUser(req: FastifyRequest): AuthUser {
  if (!req.user) throw new ApiError(401, 'UNAUTHENTICATED', 'Login required');
  return req.user;
}
