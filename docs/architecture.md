# Architecture (Phase 1)

```text
Android (installed PWA) ─ Share ─┐
Browser ─────────────────────────┤
                                 ▼
                Next.js web :3000  (same-origin; rewrites /api/* → API)
                                 ▼
                Fastify API :4000  (auth, ownership checks, validation, rate limit)
                                 │  one transaction: content_items + processing_jobs
                                 ▼
                PostgreSQL 16 + pgvector
                                 ▲  FOR UPDATE SKIP LOCKED
                Python ai-worker  (metadata extraction via SSRF-safe fetcher)
```

## Request flow: save

1. `POST /api/items` with `{url}` or `{text}`. The share sheet often puts the URL inside `text`.
2. The URL is extracted and normalized (`packages/schemas/src/url.ts`):
   - `twitter.com` and mobile hosts become `x.com`.
   - Tracking params are dropped, the host is lowercased, and the fragment and trailing slash are removed.
   - `source_type`, `source_id` and the SHA-256 `content_hash` are derived.
3. Duplicate check per user: `canonical_url` → `(source_type, source_id)` → `content_hash`. A unique-violation race is handled with a savepoint. The response is the existing item with `created: false`.
4. The item (`status = SAVED`) and an `EXTRACT_CONTENT` job are inserted in one transaction. No external fetch happens in the API.

## Worker

- Claim: one job per transaction with `FOR UPDATE SKIP LOCKED`. The claim sets `locked_by` and a lease in `locked_until`. A `RUNNING` job whose lease expired is reclaimed, and the reclaim counts as a retry.
- Sources (`worker/sources.py`, `ContentSource` adapters):
  - `XSource`: `publish.twitter.com/oembed`, then OpenGraph, then the author derived from the URL.
  - `ThreadsSource`: OpenGraph, then the author derived from the URL.
  - `WebSource`: OpenGraph and `<title>`.
- User-Agent per source:
  - `WebSource` sends a browser UA with a `compatible; SNSBookmarkIntelligence` suffix and retries once with the bot UA on 401/403. Some sites block bot UAs.
  - `ThreadsSource` and X oEmbed use the bot UA. Meta serves OpenGraph tags and resolves `/share/` links only to crawler UAs.
- Canonical resolution:
  - The Threads app shares `threads.com/share/<code>` short links, and the code differs on every share. The worker follows the link or reads `og:url` to get `/@user/post/ID`. It then sets `canonical_url`, `source_id` and `content_hash`, and keeps the short link in `metadata.aliases`.
  - If the user already has that post, the new item is merged into it: tags, collections, memo and rating carry over, and the duplicate row is deleted. The API's duplicate check also matches `metadata.aliases`.
- X titles drop `pic.twitter.com/…` and a trailing `t.co` link. `raw_text` keeps the full text.
- Completion: the job update (guarded by `locked_by`) and the metadata write are one transaction. A worker that lost its lease writes nothing. Re-running a job produces the same row, so it is idempotent.
- Errors:
  - Transient (timeout, 5xx, 429, DNS failure): `RETRY` with exponential backoff `30s · 2^n`, capped at 1 h.
  - After `WORKER_MAX_RETRIES`, or on a permanent error (4xx, blocked address): `FAILED`. The item shows the error and the UI offers a retry button, which calls `POST /api/items/:id/retry`.
- SSRF (`worker/safe_fetch.py`):
  - Only http/https on ports 80/443.
  - Every resolved IP must be globally routable. This blocks private, loopback, link-local (169.254.x.x), CGNAT and IPv4-mapped addresses.
  - The connection goes to the validated IP with Host/SNI set to the hostname, so DNS rebinding can't swap the target.
  - Redirects are re-validated on every hop, at most 5.
  - The body is capped at 2 MB and the total time is bounded. Non-text bodies are not downloaded.

## Auth

- Argon2id password hashes. The login error message is the same for unknown users and wrong passwords, and a dummy hash keeps the timing equal.
- Sessions: a 32-byte random token goes in an `httpOnly; SameSite=Lax` cookie. Only its SHA-256 is stored in `sessions`. Expiry is 30 days and slides when the session was last used more than a day ago. Logout deletes the row.
- `ALLOW_SIGNUP=false` closes signup. Auth endpoints are rate limited (`AUTH_RATE_LIMIT_MAX` per minute per IP).
- No RLS. Every query filters by `user_id`, and resources owned by another user return 404.

## Web / PWA

- `/share` reads the share-target GET params, saves, shows "저장 완료" and then goes to the Inbox.
- The middleware sends users without a session cookie to `/login?next=…`. After login they return to the original `/share?...` URL, so the shared link is not lost.
- `sw.js` is network-only and exists only for installability. It serves an offline page for navigations.

## Phase 2 hooks (not implemented)

- `processing_jobs.job_type` already allows `GENERATE_SUMMARY`, `CLASSIFY`, `GENERATE_TAGS`, `GENERATE_EMBEDDING` and `FIND_RELATIONS`. Add handlers to `HANDLED_TYPES` and enqueue the next step when the previous one completes.
- `item_tags.source`/`confidence` exist. AI tags must not overwrite rows with `source = 'USER'`. The API already upgrades a tag the user adds to `USER`.
- The `vector` extension is installed. Add `content_analysis`, `content_embeddings` and `content_relations` in new migrations.
