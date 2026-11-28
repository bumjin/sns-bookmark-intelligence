"""Platform adapters (ContentSource). Each returns Metadata for an item URL."""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Protocol
from urllib.parse import quote, urlsplit

from .html_meta import parse_oembed_tweet, parse_page_meta
from .safe_fetch import (
    BOT_USER_AGENT,
    BROWSER_USER_AGENT,
    FetchError,
    FetchResult,
    PermanentFetchError,
)


class Fetcher(Protocol):
    def __call__(self, url: str, *, headers: dict[str, str] | None = None) -> FetchResult: ...


GENERIC_TITLES = {"x", "threads", "log in to x", "x. it's what's happening", "log in • instagram"}
BOT_HEADERS = {"User-Agent": BOT_USER_AGENT}
BROWSER_HEADERS = {"User-Agent": BROWSER_USER_AGENT}


@dataclass
class Metadata:
    title: str | None = None
    author_name: str | None = None
    author_url: str | None = None
    thumbnail_url: str | None = None
    raw_text: str | None = None
    language: str | None = None
    published_at: datetime | None = None
    # Set when the fetch revealed the item's real address (e.g. a Threads /share/ short link).
    canonical_url: str | None = None
    source_id: str | None = None
    extra: dict = field(default_factory=dict)


@dataclass
class ItemRef:
    id: str
    canonical_url: str
    source_type: str


class ContentSource(Protocol):
    def fetch(self, item: ItemRef) -> Metadata: ...


def content_hash(canonical_url: str) -> str:
    """Must match packages/schemas normalizeUrl (sha256 of the canonical URL)."""
    return hashlib.sha256(canonical_url.encode()).hexdigest()


def threads_canonical(url: str | None) -> tuple[str, str] | None:
    """Same canonical form as packages/schemas normalizeUrl for Threads posts."""
    if not url:
        return None
    parts = urlsplit(url)
    host = (parts.hostname or "").lower().removeprefix("www.")
    if host not in ("threads.com", "threads.net"):
        return None
    m = re.match(r"^/(@[^/]+)/post/([A-Za-z0-9_-]+)", parts.path)
    if not m:
        return None
    return f"https://threads.com/{m.group(1)}/post/{m.group(2)}", m.group(2)


_MEDIA_LINK = re.compile(r"(?:https?://)?pic\.(?:twitter|x)\.com/\S+|https?://t\.co/\S+$")


def clean_tweet_title(text: str) -> str:
    """Drops pic.twitter.com media links (and a trailing t.co link) from a tweet used as a title."""
    cleaned = _MEDIA_LINK.sub("", text).strip()
    cleaned = re.sub(r"https?://t\.co/\S+$", "", cleaned).strip()
    return cleaned or text.strip()


def _parse_dt(value: str | None) -> datetime | None:
    if not value:
        return None
    for fmt in ("%B %d, %Y", "%b %d, %Y"):
        try:
            return datetime.strptime(value, fmt).replace(tzinfo=timezone.utc)
        except ValueError:
            pass
    try:
        d = datetime.fromisoformat(value.replace("Z", "+00:00"))
        return d if d.tzinfo else d.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _is_generic(title: str | None) -> bool:
    return not title or title.strip().lower() in GENERIC_TITLES


def _truncate(s: str, n: int) -> str:
    s = " ".join(s.split())
    return s if len(s) <= n else s[: n - 1].rstrip() + "…"


def _page_metadata(res: FetchResult, url: str) -> tuple[Metadata, dict]:
    if not res.body:
        return Metadata(), {}  # non-text resource (image, pdf...): keep fallback title
    m = parse_page_meta(res.text, res.url)
    host = urlsplit(url).hostname or ""
    md = Metadata(
        title=m["title"],
        author_name=m["author"] or m["site_name"],
        thumbnail_url=m["thumbnail"],
        raw_text=m["description"],
        language=m["language"] or None,
        published_at=_parse_dt(m["published"]),
        extra={"site_name": m["site_name"], "host": host, "truncated": res.truncated},
    )
    return md, m


class WebSource:
    def __init__(self, fetcher: Fetcher):
        self.fetch_url = fetcher

    def fetch(self, item: ItemRef) -> Metadata:
        try:
            res = self.fetch_url(item.canonical_url, headers=BROWSER_HEADERS)
        except PermanentFetchError as e:
            if e.status not in (401, 403):
                raise
            res = self.fetch_url(item.canonical_url, headers=BOT_HEADERS)
        return _page_metadata(res, item.canonical_url)[0]


def _user_from_url(url: str, pattern: str) -> str | None:
    m = re.match(pattern, urlsplit(url).path)
    return m.group(1) if m else None


class XSource:
    OEMBED = "https://publish.twitter.com/oembed?omit_script=true&dnt=true&url="

    def __init__(self, fetcher: Fetcher):
        self.fetch_url = fetcher

    def fetch(self, item: ItemRef) -> Metadata:
        user = _user_from_url(item.canonical_url, r"^/([^/]+)/status/")
        if user == "i":
            user = None
        derived = Metadata(
            author_name=f"@{user}" if user else None,
            author_url=f"https://x.com/{user}" if user else None,
        )

        # 1) oEmbed. Transient errors propagate so the job is retried.
        try:
            res = self.fetch_url(self.OEMBED + quote(item.canonical_url, safe=""), headers=BOT_HEADERS)
            data = json.loads(res.text)
            text, date_text = parse_oembed_tweet(data.get("html", ""))
            if text:
                name = data.get("author_name")
                return Metadata(
                    title=_truncate(clean_tweet_title(text), 200),
                    author_name=name or derived.author_name,
                    author_url=data.get("author_url") or derived.author_url,
                    raw_text=text[:20000],
                    published_at=_parse_dt(date_text),
                    extra={"via": "oembed"},
                )
        except PermanentFetchError:
            pass
        except (json.JSONDecodeError, ValueError):
            pass

        # 2) OpenGraph (usually login-walled for X; still try).
        try:
            m = WebSource(self.fetch_url).fetch(item)
            if not _is_generic(m.title):
                m.author_name = m.author_name or derived.author_name
                m.author_url = derived.author_url
                m.extra["via"] = "og"
                return m
            derived.thumbnail_url = m.thumbnail_url
        except PermanentFetchError:
            pass

        # 3) Derived from the URL only.
        derived.extra = {"via": "url"}
        return derived


class ThreadsSource:
    def __init__(self, fetcher: Fetcher):
        self.fetch_url = fetcher

    def fetch(self, item: ItemRef) -> Metadata:
        try:
            # Meta serves OpenGraph tags (and resolves /share/ links) only to crawler-style UAs.
            res = self.fetch_url(item.canonical_url, headers=BOT_HEADERS)
        except PermanentFetchError:
            res = None

        m, page = _page_metadata(res, item.canonical_url) if res else (Metadata(), {})
        resolved = threads_canonical(page.get("canonical")) or (threads_canonical(res.url) if res else None)
        if resolved and resolved[0] != item.canonical_url:
            m.canonical_url, m.source_id = resolved

        effective = resolved[0] if resolved else item.canonical_url
        user = _user_from_url(effective, r"^/@([^/]+)/post/")
        author_url = f"https://www.threads.com/@{user}" if user else None

        og_title = m.title or ""
        name_match = re.match(r"^(.*?)\s*\(@([^)]+)\)", og_title)
        if name_match:
            m.author_name = name_match.group(1).strip() or f"@{name_match.group(2)}"
        elif user:
            m.author_name = f"@{user}"
        m.author_url = author_url
        if m.raw_text:
            m.title = _truncate(m.raw_text, 200)
        elif _is_generic(m.title) or name_match:
            m.title = None
        m.extra["via"] = "og" if m.raw_text else "url"
        return m


def pick_source(source_type: str, fetcher: Fetcher) -> ContentSource:
    if source_type == "X":
        return XSource(fetcher)
    if source_type == "THREADS":
        return ThreadsSource(fetcher)
    return WebSource(fetcher)


__all__ = [
    "Metadata",
    "ItemRef",
    "ContentSource",
    "WebSource",
    "XSource",
    "ThreadsSource",
    "pick_source",
    "threads_canonical",
    "clean_tweet_title",
    "content_hash",
    "FetchError",
]
