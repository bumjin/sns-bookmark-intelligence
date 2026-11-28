import { fileURLToPath } from 'node:url';
import runner from 'node-pg-migrate';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resetDb } from './helpers.js';

const dir = fileURLToPath(new URL('../../../database/migrations', import.meta.url));
let pool: pg.Pool;

const migrate = (direction: 'up' | 'down') =>
  runner({
    databaseUrl: process.env.TEST_DATABASE_URL!,
    dir,
    direction,
    count: direction === 'down' ? Infinity : undefined,
    migrationsTable: 'pgmigrations',
    log: () => {},
  });

beforeAll(() => {
  pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
});
afterAll(() => pool.end());

describe('migrations', () => {
  it('apply up -> down -> up cleanly', async () => {
    await migrate('down');
    const gone = await pool.query("SELECT to_regclass('public.content_items') AS t");
    expect(gone.rows[0].t).toBeNull();
    await migrate('up');
    const back = await pool.query("SELECT to_regclass('public.content_items') AS t");
    expect(back.rows[0].t).not.toBeNull();
  });

  it('enforces uniqueness constraints', async () => {
    await resetDb(pool);
    const u = await pool.query(
      "INSERT INTO users (email, password_hash) VALUES ('a@b.c','x') RETURNING id",
    );
    const uid = u.rows[0].id;
    const ins = (canonical: string, sid: string | null) =>
      pool.query(
        `INSERT INTO content_items (user_id, source_type, source_id, original_url, canonical_url, content_hash)
         VALUES ($1,'X',$2,$3,$3,'h')`,
        [uid, sid, canonical],
      );
    await ins('https://x.com/a/status/1', '1');
    await expect(ins('https://x.com/a/status/1', null)).rejects.toThrow(/canonical_key/);
    await expect(ins('https://x.com/b/status/1', '1')).rejects.toThrow(/source_key/);
    await expect(
      pool.query("INSERT INTO users (email, password_hash) VALUES ('A@B.C','x')"),
    ).rejects.toThrow(/email_lower_key/);
    await resetDb(pool);
  });
});
