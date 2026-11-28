// Creates (if needed) and migrates the test database: pnpm db:migrate:test
import pg from 'pg';
import runner from 'node-pg-migrate';
import { fileURLToPath } from 'node:url';

const base = process.env.DATABASE_URL;
if (!base) throw new Error('DATABASE_URL is required');
const url = process.env.TEST_DATABASE_URL ?? Object.assign(new URL(base), { pathname: '/sbi_test' }).toString();
const dbName = new URL(url).pathname.slice(1);
if (!/^[a-z0-9_]+$/i.test(dbName)) throw new Error('Unsafe database name');

const admin = new URL(url);
admin.pathname = '/postgres';
const c = new pg.Client({ connectionString: admin.toString() });
await c.connect();
const r = await c.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
if (r.rowCount === 0) await c.query(`CREATE DATABASE "${dbName}"`);
await c.end();

await runner({
  databaseUrl: url,
  dir: fileURLToPath(new URL('../database/migrations', import.meta.url)),
  direction: 'up',
  migrationsTable: 'pgmigrations',
});
