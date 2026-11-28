import json

import pytest

from worker.jobs import claim_job, process_job, run_once
from worker.safe_fetch import FetchResult, PermanentFetchError, TransientFetchError

HTML = '<html lang="en"><head><title>T</title><meta property="og:title" content="Hello"><meta property="og:image" content="https://cdn.test/i.png"></head></html>'


def ok_fetcher(url, **kw):
    return FetchResult(url, 200, "text/html", HTML.encode(), False)


def item_row(conn, item_id):
    return conn.execute("SELECT * FROM content_items WHERE id=%s", (item_id,)).fetchone()


def job_row(conn, job_id):
    return conn.execute("SELECT * FROM processing_jobs WHERE id=%s", (job_id,)).fetchone()


def test_processes_job_and_fills_metadata(conn, settings, make_item):
    item_id, job_id = make_item()
    assert run_once(conn, settings, ok_fetcher) == "COMPLETED"
    item = item_row(conn, item_id)
    assert item["status"] == "COMPLETED"
    assert item["title"] == "Hello"
    assert item["thumbnail_url"] == "https://cdn.test/i.png"
    assert item["language"] == "en"
    assert job_row(conn, job_id)["status"] == "COMPLETED"
    assert run_once(conn, settings, ok_fetcher) is None


def test_running_same_job_twice_is_idempotent(conn, settings, make_item):
    item_id, job_id = make_item()
    run_once(conn, settings, ok_fetcher)
    first = item_row(conn, item_id)
    conn.execute("UPDATE processing_jobs SET status='PENDING' WHERE id=%s", (job_id,))
    run_once(conn, settings, ok_fetcher)
    second = item_row(conn, item_id)
    for col in ("title", "author_name", "thumbnail_url", "raw_text", "status", "language"):
        assert first[col] == second[col]
    assert conn.execute("SELECT count(*) AS n FROM processing_jobs").fetchone()["n"] == 1
    assert conn.execute("SELECT count(*) AS n FROM content_items").fetchone()["n"] == 1


def test_claim_is_exclusive(conn, settings, make_item):
    make_item()
    first = claim_job(conn, settings)
    second = claim_job(conn, settings)
    assert first is not None and second is None


def test_expired_lease_is_reclaimed(conn, settings, make_item):
    item_id, job_id = make_item()
    claim_job(conn, settings)
    assert claim_job(conn, settings) is None  # lease still valid
    conn.execute("UPDATE processing_jobs SET locked_until = now() - interval '1 minute' WHERE id=%s", (job_id,))
    reclaimed = claim_job(conn, settings)
    assert reclaimed is not None and reclaimed.id == str(job_id)
    assert reclaimed.retry_count == 1
    assert process_job(conn, reclaimed, settings, ok_fetcher) == "COMPLETED"


def test_transient_error_schedules_retry_with_backoff(conn, settings, make_item):
    item_id, job_id = make_item()

    def boom(url, **kw):
        raise TransientFetchError("HTTP 503")

    assert run_once(conn, settings, boom) == "RETRY"
    job = job_row(conn, job_id)
    assert job["status"] == "RETRY" and job["retry_count"] == 1
    wait = conn.execute(
        "SELECT extract(epoch FROM (run_after - now())) AS s FROM processing_jobs WHERE id=%s", (job_id,)
    ).fetchone()["s"]
    assert wait > 10
    assert item_row(conn, item_id)["status"] == "EXTRACTING"
    assert run_once(conn, settings, ok_fetcher) is None  # not due yet

    conn.execute("UPDATE processing_jobs SET run_after = now() WHERE id=%s", (job_id,))
    assert run_once(conn, settings, ok_fetcher) == "COMPLETED"
    assert item_row(conn, item_id)["error_message"] is None


def test_fails_after_max_retries(conn, settings, make_item):
    item_id, job_id = make_item()

    def boom(url, **kw):
        raise TransientFetchError("HTTP 503")

    results = []
    for _ in range(10):
        conn.execute("UPDATE processing_jobs SET run_after = now() WHERE id=%s AND status='RETRY'", (job_id,))
        r = run_once(conn, settings, boom)
        if r is None:
            break
        results.append(r)
    assert results[-1] == "FAILED"
    assert results.count("RETRY") == settings.max_retries
    assert item_row(conn, item_id)["status"] == "FAILED"
    assert "503" in item_row(conn, item_id)["error_message"]


def test_permanent_error_fails_immediately(conn, settings, make_item):
    item_id, _ = make_item()

    def gone(url, **kw):
        raise PermanentFetchError("HTTP 404")

    assert run_once(conn, settings, gone) == "FAILED"
    assert item_row(conn, item_id)["status"] == "FAILED"


def test_lost_lease_does_not_write(conn, settings, make_item):
    item_id, job_id = make_item()
    job = claim_job(conn, settings)

    def steal(url, **kw):
        conn.execute("UPDATE processing_jobs SET locked_by='other-worker' WHERE id=%s", (job_id,))
        return ok_fetcher(url)

    assert process_job(conn, job, settings, steal) == "LOST"
    assert item_row(conn, item_id)["title"] is None


def test_deleted_item_completes_job(conn, settings, make_item):
    item_id, job_id = make_item()
    job = claim_job(conn, settings)
    conn.execute("DELETE FROM content_items WHERE id=%s", (item_id,))  # cascades the job row
    assert process_job(conn, job, settings, ok_fetcher) == "COMPLETED"
    assert conn.execute("SELECT count(*) AS n FROM processing_jobs").fetchone()["n"] == 0


def test_x_item_uses_x_source(conn, settings, make_item):
    item_id, _ = make_item("https://x.com/foo/status/1", "X", "1")
    oembed = {
        "author_name": "Foo",
        "author_url": "https://twitter.com/foo",
        "html": '<blockquote><p>hello world</p>&mdash; Foo (@foo) <a href="u">May 1, 2024</a></blockquote>',
    }

    def fetcher(url, **kw):
        assert "oembed" in url
        return FetchResult(url, 200, "application/json", json.dumps(oembed).encode(), False)

    assert run_once(conn, settings, fetcher) == "COMPLETED"
    it = item_row(conn, item_id)
    assert it["title"] == "hello world" and it["author_name"] == "Foo" and it["raw_text"] == "hello world"


# --- canonical resolution and duplicate merge (Threads /share/ links) ---

SHORT = "https://threads.com/share/_0gKOrTMj"
POST = "https://threads.com/@pbl.junil/post/DgRIS9DEegB"
THREADS_HTML = (
    '<html><head><meta property="og:title" content="박준일 (@pbl.junil) on Threads">'
    '<meta property="og:description" content="본문">'
    f'<meta property="og:url" content="https://www.threads.com/@pbl.junil/post/DgRIS9DEegB"></head></html>'
)


def threads_fetcher(url, **kw):
    return FetchResult(POST, 200, "text/html", THREADS_HTML.encode(), False)


def test_short_link_is_replaced_by_canonical(conn, settings, make_item):
    item_id, _ = make_item(SHORT, "THREADS")
    assert run_once(conn, settings, threads_fetcher) == "COMPLETED"
    it = item_row(conn, item_id)
    assert it["canonical_url"] == POST
    assert it["source_id"] == "DgRIS9DEegB"
    assert it["metadata"]["aliases"] == [SHORT]
    assert it["title"] == "본문"
    # idempotent: running again keeps a single alias
    conn.execute("UPDATE processing_jobs SET status='PENDING'")
    run_once(conn, settings, threads_fetcher)
    assert item_row(conn, item_id)["metadata"]["aliases"] == [SHORT]


def test_short_link_duplicate_is_merged_into_existing(conn, settings, make_item):
    existing_id, existing_job = make_item(POST, "THREADS", "DgRIS9DEegB")
    conn.execute("UPDATE processing_jobs SET status='COMPLETED' WHERE id=%s", (existing_job,))
    conn.execute("UPDATE content_items SET memo = NULL WHERE id=%s", (existing_id,))
    new_id, _ = make_item(SHORT, "THREADS")
    user_id = item_row(conn, new_id)["user_id"]
    tag = conn.execute(
        "INSERT INTO tags (user_id, name, normalized_name) VALUES (%s,'mcp','mcp') RETURNING id", (user_id,)
    ).fetchone()["id"]
    col = conn.execute(
        "INSERT INTO collections (user_id, name) VALUES (%s,'Read') RETURNING id", (user_id,)
    ).fetchone()["id"]
    conn.execute("INSERT INTO item_tags (item_id, tag_id) VALUES (%s,%s)", (new_id, tag))
    conn.execute("INSERT INTO item_collections (item_id, collection_id) VALUES (%s,%s)", (new_id, col))
    conn.execute("UPDATE content_items SET memo='keep me' WHERE id=%s", (new_id,))

    assert run_once(conn, settings, threads_fetcher) == "COMPLETED"

    assert item_row(conn, new_id) is None
    ex = item_row(conn, existing_id)
    assert ex["memo"] == "keep me"
    assert ex["title"] == "본문"
    assert ex["metadata"]["aliases"] == [SHORT]
    assert conn.execute("SELECT count(*) AS n FROM item_tags WHERE item_id=%s", (existing_id,)).fetchone()["n"] == 1
    assert conn.execute("SELECT count(*) AS n FROM item_collections WHERE item_id=%s", (existing_id,)).fetchone()["n"] == 1
    assert conn.execute("SELECT count(*) AS n FROM content_items").fetchone()["n"] == 1
