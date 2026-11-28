import os
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

import psycopg
import pytest
from psycopg.rows import dict_row

from worker.config import Settings


def _load_env():
    env = Path(__file__).resolve().parents[3] / ".env"
    if env.exists():
        for line in env.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip())


_load_env()


def test_dsn() -> str:
    if os.environ.get("TEST_DATABASE_URL"):
        return os.environ["TEST_DATABASE_URL"]
    parts = urlsplit(os.environ["DATABASE_URL"])
    return urlunsplit(parts._replace(path="/sbi_test"))


@pytest.fixture
def settings() -> Settings:
    return Settings(database_url=test_dsn(), worker_id="test-worker", max_retries=3)


@pytest.fixture
def conn():
    try:
        c = psycopg.connect(test_dsn(), row_factory=dict_row, autocommit=True)
    except psycopg.OperationalError as e:  # pragma: no cover
        pytest.skip(f"test database unavailable: {e}")
    c.execute(
        "TRUNCATE processing_jobs, item_tags, item_collections, tags, collections,"
        " content_items, sessions, users RESTART IDENTITY CASCADE"
    )
    yield c
    c.close()


@pytest.fixture
def make_item(conn):
    user_id = conn.execute(
        "INSERT INTO users (email, password_hash) VALUES ('w@example.com','x') RETURNING id"
    ).fetchone()["id"]

    def _make(url="https://example.com/a", source_type="WEB", source_id=None, title=None):
        item_id = conn.execute(
            """INSERT INTO content_items
                 (user_id, source_type, source_id, original_url, canonical_url, title, content_hash)
               VALUES (%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
            (user_id, source_type, source_id, url, url, title, url),
        ).fetchone()["id"]
        job_id = conn.execute(
            "INSERT INTO processing_jobs (content_item_id, job_type) VALUES (%s,'EXTRACT_CONTENT') RETURNING id",
            (item_id,),
        ).fetchone()["id"]
        return item_id, job_id

    return _make
