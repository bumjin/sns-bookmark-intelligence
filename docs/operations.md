# Operations

## Services

`docker compose up -d --build` starts `postgres`, `api`, `web` and `ai-worker`. Data lives in the named volume `pgdata`.

- `api` runs `node-pg-migrate up` before it starts. Migrations hold an advisory lock, so run only one API replica.
- `web` resolves its `/api` rewrite at build time from the `API_INTERNAL_URL` build arg (default `http://api:4000`).
- Secrets go only in `.env`. That file is git- and docker-ignored, and only `.env.example` is committed.

## Migrations

```powershell
pnpm db:migrate        # apply pending (host → DATABASE_URL)
pnpm db:rollback       # roll back the last migration
pnpm db:migrate:test   # create/migrate the sbi_test database
```

Rollback strategy:
1. Take a backup.
2. Run `pnpm db:rollback`. Each migration has a tested `Down` section.
3. Redeploy the previous image.

The integration test `migrations.test.ts` runs a full down → up on every test run.

## Backup and restore

```powershell
pwsh scripts/backup.ps1                                   # → backups/sbi-<timestamp>.dump (pg_dump -Fc)
pwsh scripts/restore.ps1 -File backups/sbi-....dump       # restores into sbi_restore for verification
```

To restore over the live DB:
1. Stop `api` and `ai-worker`.
2. Run `restore.ps1 -File … -Target sbi`.
3. Start `api` and `ai-worker` again.

Schedule `backup.ps1` with Windows Task Scheduler (or cron on Linux) and copy the dumps off the machine.

## Upgrading PostgreSQL / pgvector

The image tag is pinned to major version 16. To upgrade:
1. Run `backup.ps1`.
2. Change the image tag.
3. Start the new postgres on a fresh volume.
4. `restore.ps1 -Target sbi`.
5. Run `ALTER EXTENSION vector UPDATE;`.

Minor versions are updated with `docker compose pull postgres` followed by `docker compose up -d postgres`.

## Checks

- Health: `GET /health` returns 503 when the DB is down.
- Index usage: `organize-search.test.ts` asserts that both GIN indexes are usable (`EXPLAIN`). For slow queries, enable `log_min_duration_statement` in Postgres.
- Stuck jobs:
  ```sql
  SELECT status, count(*) FROM processing_jobs GROUP BY 1;
  ```
  Expired `RUNNING` leases are reclaimed automatically.

## Windows note: two Docker engines

If more than one Docker context is running (for example `desktop-linux` and another WSL engine), each one can publish port 5432. The host's `localhost:5432` then reaches whichever engine bound it first. Check `docker context ls`, and stop the stack in the other context, or change `POSTGRES_PORT`.
