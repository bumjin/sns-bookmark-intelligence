# Database

PostgreSQL 16 with `pgvector` (image `pgvector/pgvector:pg16`, pinned major version). Extensions: `pg_trgm`, `vector`.
Schema changes are made only by SQL migrations in `database/migrations` (node-pg-migrate, `-- Up Migration` / `-- Down Migration` sections).

## Tables

| Table | Purpose | Key constraints |
| --- | --- | --- |
| `users` | account + profile (`display_name`, `avatar_url`) | unique `lower(email)` |
| `sessions` | session token hashes, `expires_at`, `last_used_at` | unique `token_hash`, cascade on user |
| `content_items` | saved URL + extracted metadata + user state (memo, is_read, is_archived, rating) | unique `(user_id, canonical_url)`; unique `(user_id, source_type, source_id) WHERE source_id IS NOT NULL`; index `(user_id, content_hash)` |
| `collections` | user collections | unique `(user_id, lower(name))` |
| `item_collections` | item ↔ collection (`item_id` = `content_items.id`) | PK `(item_id, collection_id)` |
| `tags` | user tags | unique `(user_id, normalized_name)` |
| `item_tags` | item ↔ tag, `source` USER/AI, `confidence` | PK `(item_id, tag_id)` |
| `processing_jobs` | async work queue | unique `(content_item_id, job_type) WHERE status IN (PENDING, RUNNING, RETRY)` |

Single-user model: user state lives on `content_items`. There is no `user_items` table.

## Status values

- `content_items.status`: `SAVED → EXTRACTING → COMPLETED | FAILED` (`EXTRACTING` also while a retry is scheduled)
- `processing_jobs.status`: `PENDING → RUNNING → COMPLETED | RETRY → … | FAILED`

## Search

- `search_vector` is a generated `tsvector` using the `simple` config, so it does no language-specific stemming and works for Korean. Weights: title A, author and memo B, raw_text C. It has a GIN index.
- `search_text` is a generated text column (title, author, memo, URL) with a `gin_trgm_ops` index. It handles partial, substring matches such as `kube` → `Kubernetes`.
- `GET /api/search` matches prefix tsquery terms, ILIKE on every token, or an exact tag name. It ranks by `ts_rank_cd + 0.5 · word_similarity`.

## Worker role

Migration `…005` creates the `NOLOGIN` role `sbi_worker` with `SELECT, UPDATE` on `content_items` and `processing_jobs` only. To use it:

```sql
ALTER ROLE sbi_worker LOGIN PASSWORD '<secret>';
```

Then set `WORKER_DATABASE_URL=postgres://sbi_worker:<secret>@postgres:5432/sbi` in `.env`.
