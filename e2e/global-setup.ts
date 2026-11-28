import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';
import runner from 'node-pg-migrate';

const root = path.resolve(__dirname, '..');

export const E2E_DB = 'sbi_e2e';

export function e2eDatabaseUrl(): string {
  const base = process.env.DATABASE_URL;
  if (!base) throw new Error('DATABASE_URL must be set (see .env)');
  const u = new URL(base);
  u.pathname = `/${E2E_DB}`;
  return u.toString();
}

let worker: ChildProcess | undefined;

export default async function globalSetup() {
  const url = e2eDatabaseUrl();
  const admin = new URL(url);
  admin.pathname = '/postgres';
  const c = new pg.Client({ connectionString: admin.toString() });
  await c.connect();
  const exists = await c.query('SELECT 1 FROM pg_database WHERE datname = $1', [E2E_DB]);
  if (exists.rowCount === 0) await c.query(`CREATE DATABASE ${E2E_DB}`);
  await c.end();

  await runner({
    databaseUrl: url,
    dir: path.join(root, 'database', 'migrations'),
    direction: 'up',
    migrationsTable: 'pgmigrations',
    log: () => {},
  });
  const db = new pg.Client({ connectionString: url });
  await db.connect();
  await db.query(
    'TRUNCATE processing_jobs, item_tags, item_collections, tags, collections, content_items, sessions, users RESTART IDENTITY CASCADE',
  );
  await db.end();

  const python =
    process.platform === 'win32'
      ? path.join(root, 'workers/ai-worker/.venv/Scripts/python.exe')
      : path.join(root, 'workers/ai-worker/.venv/bin/python');
  worker = spawn(python, ['-m', 'worker.main'], {
    cwd: path.join(root, 'workers/ai-worker'),
    env: { ...process.env, DATABASE_URL: url, WORKER_POLL_INTERVAL_SEC: '1' },
    stdio: 'inherit',
  });

  return async () => {
    worker?.kill();
    if (process.platform === 'win32') {
      // Playwright does not reliably kill the pnpm -> node process tree on Windows.
      spawnSync(
        'powershell',
        [
          '-NoProfile',
          '-Command',
          'Get-NetTCPConnection -LocalPort 4100,3100 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }',
        ],
        { stdio: 'ignore' },
      );
    }
  };
}
