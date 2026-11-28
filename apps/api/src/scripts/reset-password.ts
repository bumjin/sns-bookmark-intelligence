// Usage: pnpm user:reset-password -- <email>   (new password via NEW_PASSWORD env or prompt)
import argon2 from 'argon2';
import { createInterface } from 'node:readline/promises';
import { loadConfig } from '../config.js';
import { createPool } from '../db.js';

const email = process.argv.slice(2).find((a) => a !== '--')?.trim().toLowerCase();
if (!email) {
  console.error('Usage: pnpm user:reset-password -- <email>');
  process.exit(1);
}

let password = process.env.NEW_PASSWORD;
if (!password) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  password = await rl.question('New password: ');
  rl.close();
}
if (!password || password.length < 8) {
  console.error('Password must be at least 8 characters');
  process.exit(1);
}

const pool = createPool(loadConfig().databaseUrl);
const hash = await argon2.hash(password, { type: argon2.argon2id });
const r = await pool.query('UPDATE users SET password_hash = $2 WHERE lower(email) = $1 RETURNING id', [
  email,
  hash,
]);
if (r.rowCount === 0) {
  console.error('No such user');
  process.exitCode = 1;
} else {
  await pool.query('DELETE FROM sessions WHERE user_id = $1', [r.rows[0].id]);
  console.log('Password updated; existing sessions revoked.');
}
await pool.end();
