import { fileURLToPath } from 'node:url';
import pg from 'pg';
import runner from 'node-pg-migrate';

function testUrl(): string {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  const base = process.env.DATABASE_URL;
  if (!base) throw new Error('DATABASE_URL or TEST_DATABASE_URL must be set');
  const u = new URL(base);
  u.pathname = '/sbi_test';
  return u.toString();
}

export default async function setup() {
  const url = testUrl();
  process.env.TEST_DATABASE_URL = url;

  const target = new URL(url);
  const dbName = target.pathname.slice(1);
  if (!/^[a-z0-9_]+$/i.test(dbName)) throw new Error('Unsafe test database name');
  const admin = new URL(url);
  admin.pathname = '/postgres';
  const client = new pg.Client({ connectionString: admin.toString() });
  await client.connect();
  const exists = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
  if (exists.rowCount === 0) await client.query(`CREATE DATABASE "${dbName}"`);
  await client.end();

  await runner({
    databaseUrl: url,
    dir: fileURLToPath(new URL('../../../database/migrations', import.meta.url)),
    direction: 'up',
    migrationsTable: 'pgmigrations',
    log: () => {},
  });
}
