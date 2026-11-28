"""Postgres-backed job queue (FOR UPDATE SKIP LOCKED) and job processing."""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Callable

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from .config import Settings
from .safe_fetch import FetchError
from .sources import Fetcher, ItemRef, Metadata, content_hash, pick_source

log = logging.getLogger("worker")

HANDLED_TYPES = ["EXTRACT_CONTENT"]

CLAIM_SQL = """
WITH c AS (
  SELECT id FROM processing_jobs
   WHERE job_type = ANY(%(types)s)
     AND ((status IN ('PENDING','RETRY') AND run_after <= now())
          OR (status = 'RUNNING' AND locked_until < now()))
   ORDER BY priority DESC, run_after, created_at
   FOR UPDATE SKIP LOCKED
   LIMIT 1)
UPDATE processing_jobs j
   SET status = 'RUNNING',
       locked_by = %(worker)s,
       locked_until = now() + make_interval(secs => %(lease)s),
       started_at = now(),
       retry_count = CASE WHEN j.status = 'RUNNING' THEN j.retry_count + 1 ELSE j.retry_count END
  FROM c
 WHERE j.id = c.id
RETURNING j.id, j.content_item_id, j.job_type, j.retry_count
"""


@dataclass
class Job:
    id: str
    content_item_id: str
    job_type: str
    retry_count: int


def connect(settings: Settings) -> psycopg.Connection:
    # autocommit: every `conn.transaction()` block is a real, separately committed transaction
    return psycopg.connect(settings.database_url, row_factory=dict_row, autocommit=True)


def claim_job(conn: psycopg.Connection, settings: Settings) -> Job | None:
    with conn.transaction():
        row = conn.execute(
            CLAIM_SQL,
            {"types": HANDLED_TYPES, "worker": settings.worker_id, "lease": settings.lease_seconds},
        ).fetchone()
    if not row:
        return None
    return Job(
        id=str(row["id"]),
        content_item_id=str(row["content_item_id"]),
        job_type=row["job_type"],
        retry_count=row["retry_count"],
    )


def backoff_seconds(retry_count: int, settings: Settings) -> int:
    return min(settings.backoff_base_seconds * (2**retry_count), settings.backoff_cap_seconds)


def _load_item(conn: psycopg.Connection, item_id: str) -> ItemRef | None:
    r = conn.execute(
        "SELECT id, canonical_url, source_type FROM content_items WHERE id = %s", (item_id,)
    ).fetchone()
    return ItemRef(id=str(r["id"]), canonical_url=r["canonical_url"], source_type=r["source_type"]) if r else None


def _complete(conn: psycopg.Connection, job: Job, settings: Settings, md: Metadata) -> bool:
    """Writes metadata and completes the job atomically. Returns False if the lease was lost."""
    try:
        with conn.transaction():
            _complete_tx(conn, job, settings, md)
    except _LeaseLost:
        return False
    return True


class _LeaseLost(Exception):
    pass


def _complete_tx(conn: psycopg.Connection, job: Job, settings: Settings, md: Metadata) -> None:
    done = conn.execute(
        """UPDATE processing_jobs
              SET status='COMPLETED', completed_at=now(), locked_until=NULL, error_message=NULL
            WHERE id=%s AND status='RUNNING' AND locked_by=%s""",
        (job.id, settings.worker_id),
    )
    if done.rowcount == 0:
        raise _LeaseLost()
    target = _resolve_canonical(conn, job.content_item_id, md)
    _write_metadata(conn, target, md)
    if target != job.content_item_id:
        _merge_into(conn, job.content_item_id, target)


def _resolve_canonical(conn: psycopg.Connection, item_id: str, md: Metadata) -> str:
    """Applies a canonical URL discovered during fetch (e.g. Threads /share/ link → /@user/post/ID).

    Returns the id that should receive the metadata: the item itself, or an existing item of the
    same user that already has that canonical URL (the current item is then merged into it).
    """
    if not md.canonical_url:
        return item_id
    row = conn.execute(
        "SELECT user_id, canonical_url, source_type FROM content_items WHERE id = %s FOR UPDATE",
        (item_id,),
    ).fetchone()
    if row is None or row["canonical_url"] == md.canonical_url:
        return item_id
    dup = conn.execute(
        """SELECT id FROM content_items
            WHERE user_id = %s AND id <> %s
              AND (canonical_url = %s OR (source_id IS NOT NULL AND source_type = %s AND source_id = %s))
            ORDER BY saved_at LIMIT 1 FOR UPDATE""",
        (row["user_id"], item_id, md.canonical_url, row["source_type"], md.source_id),
    ).fetchone()
    if dup is not None:
        return str(dup["id"])
    conn.execute(
        """UPDATE content_items
              SET canonical_url = %s, source_id = %s, content_hash = %s,
                  metadata = jsonb_set(metadata, '{aliases}',
                               COALESCE(metadata->'aliases', '[]'::jsonb) || to_jsonb(canonical_url::text))
            WHERE id = %s""",
        (md.canonical_url, md.source_id, content_hash(md.canonical_url), item_id),
    )
    return item_id


def _merge_into(conn: psycopg.Connection, src: str, dst: str) -> None:
    """Moves user state from duplicate item `src` into `dst`, then deletes `src`."""
    conn.execute(
        """INSERT INTO item_tags (item_id, tag_id, source, confidence)
           SELECT %s, tag_id, source, confidence FROM item_tags WHERE item_id = %s
           ON CONFLICT DO NOTHING""",
        (dst, src),
    )
    conn.execute(
        """INSERT INTO item_collections (item_id, collection_id)
           SELECT %s, collection_id FROM item_collections WHERE item_id = %s
           ON CONFLICT DO NOTHING""",
        (dst, src),
    )
    conn.execute(
        """UPDATE content_items d
              SET memo = COALESCE(d.memo, s.memo),
                  rating = COALESCE(d.rating, s.rating),
                  metadata = jsonb_set(d.metadata, '{aliases}',
                               COALESCE(d.metadata->'aliases', '[]'::jsonb)
                               || COALESCE(s.metadata->'aliases', '[]'::jsonb)
                               || to_jsonb(s.canonical_url::text))
             FROM content_items s
            WHERE d.id = %s AND s.id = %s""",
        (dst, src),
    )
    conn.execute("DELETE FROM content_items WHERE id = %s", (src,))  # cascades its jobs
    log.info("merged duplicate item %s into %s", src, dst)


def _write_metadata(conn: psycopg.Connection, item_id: str, md: Metadata) -> None:
    conn.execute(
        """UPDATE content_items SET
             title         = COALESCE(%(title)s, title),
             author_name   = COALESCE(%(author)s, author_name),
             author_url    = COALESCE(%(author_url)s, author_url),
             thumbnail_url = COALESCE(%(thumb)s, thumbnail_url),
             raw_text      = COALESCE(%(raw)s, raw_text),
             language      = COALESCE(%(lang)s, language),
             published_at  = COALESCE(%(pub)s, published_at),
             metadata      = metadata || %(extra)s,
             status        = 'COMPLETED',
             error_message = NULL
           WHERE id = %(id)s""",
        {
            "title": md.title,
            "author": md.author_name,
            "author_url": md.author_url,
            "thumb": md.thumbnail_url,
            "raw": md.raw_text,
            "lang": md.language,
            "pub": md.published_at,
            "extra": Jsonb(md.extra),
            "id": item_id,
        },
    )


def _fail(conn: psycopg.Connection, job: Job, settings: Settings, err: Exception, retryable: bool):
    message = f"{type(err).__name__}: {err}"[:500]
    will_retry = retryable and job.retry_count < settings.max_retries
    with conn.transaction():
        if will_retry:
            conn.execute(
                """UPDATE processing_jobs
                      SET status='RETRY', retry_count=retry_count+1, error_message=%s,
                          run_after = now() + make_interval(secs => %s), locked_until=NULL
                    WHERE id=%s AND locked_by=%s""",
                (message, backoff_seconds(job.retry_count, settings), job.id, settings.worker_id),
            )
            conn.execute(
                "UPDATE content_items SET status='EXTRACTING', error_message=%s WHERE id=%s",
                (message, job.content_item_id),
            )
        else:
            conn.execute(
                """UPDATE processing_jobs
                      SET status='FAILED', error_message=%s, completed_at=now(), locked_until=NULL
                    WHERE id=%s AND locked_by=%s""",
                (message, job.id, settings.worker_id),
            )
            conn.execute(
                "UPDATE content_items SET status='FAILED', error_message=%s WHERE id=%s",
                (message, job.content_item_id),
            )


def process_job(
    conn: psycopg.Connection, job: Job, settings: Settings, fetcher: Fetcher
) -> str:
    """Runs one claimed job. Returns COMPLETED, RETRY, FAILED or LOST. Safe to run repeatedly."""
    try:
        item = _load_item(conn, job.content_item_id)
        if item is None:  # item deleted meanwhile
            with conn.transaction():
                conn.execute(
                    "UPDATE processing_jobs SET status='COMPLETED', completed_at=now() WHERE id=%s",
                    (job.id,),
                )
            return "COMPLETED"
        with conn.transaction():
            conn.execute(
                "UPDATE content_items SET status='EXTRACTING' WHERE id=%s AND status<>'COMPLETED'",
                (item.id,),
            )
        md = pick_source(item.source_type, fetcher).fetch(item)
        return "COMPLETED" if _complete(conn, job, settings, md) else "LOST"
    except FetchError as e:
        log.warning("job %s fetch error: %s", job.id, e)
        _fail(conn, job, settings, e, e.retryable)
        return "RETRY" if (e.retryable and job.retry_count < settings.max_retries) else "FAILED"
    except Exception as e:  # unexpected: treat as retryable, bounded by max_retries
        log.exception("job %s crashed", job.id)
        _fail(conn, job, settings, e, True)
        return "RETRY" if job.retry_count < settings.max_retries else "FAILED"


def run_once(
    conn: psycopg.Connection, settings: Settings, fetcher: Fetcher
) -> str | None:
    job = claim_job(conn, settings)
    if job is None:
        return None
    return process_job(conn, job, settings, fetcher)

