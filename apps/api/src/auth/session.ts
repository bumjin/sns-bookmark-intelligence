import { createHash, randomBytes } from 'node:crypto';
import type { Queryable } from '../db.js';

export const SESSION_COOKIE = 'sbi_session';
const RENEW_AFTER_MS = 24 * 60 * 60 * 1000;

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export interface AuthUser {
  id: string;
  email: string;
  displayName: string | null;
}

export async function createSession(db: Queryable, userId: string, ttlDays: number) {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + ttlDays * 86_400_000);
  await db.query('INSERT INTO sessions (user_id, token_hash, expires_at) VALUES ($1,$2,$3)', [
    userId,
    hashToken(token),
    expiresAt,
  ]);
  return { token, expiresAt };
}

/** Returns the user for a valid, unexpired session token and slides expiry. */
export async function resolveSession(
  db: Queryable,
  token: string,
  ttlDays: number,
): Promise<{ user: AuthUser; expiresAt: Date; renewed: boolean } | null> {
  const r = await db.query(
    `SELECT s.id AS sid, s.expires_at, s.last_used_at, u.id, u.email, u.display_name
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [hashToken(token)],
  );
  const row = r.rows[0];
  if (!row) return null;
  let expiresAt: Date = row.expires_at;
  let renewed = false;
  if (Date.now() - new Date(row.last_used_at).getTime() > RENEW_AFTER_MS) {
    expiresAt = new Date(Date.now() + ttlDays * 86_400_000);
    await db.query('UPDATE sessions SET last_used_at = now(), expires_at = $2 WHERE id = $1', [
      row.sid,
      expiresAt,
    ]);
    renewed = true;
  }
  return {
    user: { id: row.id, email: row.email, displayName: row.display_name },
    expiresAt,
    renewed,
  };
}

export async function deleteSession(db: Queryable, token: string) {
  await db.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]);
}
