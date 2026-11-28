"""Minimal, dependency-free HTML metadata extraction."""

from __future__ import annotations

from html.parser import HTMLParser
from urllib.parse import urljoin


class _HeadParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.meta: dict[str, str] = {}
        self.title = ""
        self.canonical: str | None = None
        self.lang: str | None = None
        self._in_title = False
        self._done = False

    def handle_starttag(self, tag, attrs):
        if self._done:
            return
        a = {k.lower(): (v or "") for k, v in attrs}
        if tag == "html" and a.get("lang"):
            self.lang = a["lang"]
        elif tag == "title":
            self._in_title = True
        elif tag == "meta":
            key = (a.get("property") or a.get("name") or "").lower()
            if key and "content" in a and key not in self.meta:
                self.meta[key] = a["content"].strip()
        elif tag == "link" and "canonical" in a.get("rel", "").lower().split():
            self.canonical = a.get("href") or self.canonical
        elif tag == "body":
            self._done = True

    def handle_endtag(self, tag):
        if tag == "title":
            self._in_title = False

    def handle_data(self, data):
        if self._in_title and not self._done:
            self.title += data


def _clean(s: str | None, limit: int) -> str | None:
    if not s:
        return None
    s = " ".join(s.split())
    return s[:limit] or None


def _http_url(base: str, value: str | None) -> str | None:
    if not value:
        return None
    u = urljoin(base, value.strip())
    return u if u.lower().startswith(("http://", "https://")) else None


def parse_page_meta(html: str, base_url: str) -> dict:
    p = _HeadParser()
    try:
        p.feed(html)
        p.close()
    except Exception:  # malformed HTML must never crash a job
        pass
    m = p.meta
    return {
        "title": _clean(m.get("og:title") or m.get("twitter:title") or p.title, 500),
        "description": _clean(m.get("og:description") or m.get("twitter:description") or m.get("description"), 20000),
        "author": _clean(m.get("author") or m.get("article:author") or m.get("twitter:creator"), 200),
        "site_name": _clean(m.get("og:site_name"), 200),
        "thumbnail": _http_url(base_url, m.get("og:image") or m.get("twitter:image")),
        "published": _clean(m.get("article:published_time") or m.get("og:article:published_time"), 64),
        "canonical": _http_url(base_url, p.canonical or m.get("og:url")),
        "language": _clean((p.lang or m.get("og:locale") or "").replace("_", "-"), 16),
    }


class _TweetParser(HTMLParser):
    """Extracts the tweet text and date string from an oEmbed blockquote."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.text_parts: list[str] = []
        self.date_text = ""
        self._in_p = False
        self._p_done = False
        self._in_a = False
        self._last_a = ""

    def handle_starttag(self, tag, attrs):
        if tag == "p" and not self._p_done:
            self._in_p = True
        elif tag == "br" and self._in_p:
            self.text_parts.append("\n")
        elif tag == "a":
            self._in_a = True
            self._last_a = ""

    def handle_endtag(self, tag):
        if tag == "p" and self._in_p:
            self._in_p = False
            self._p_done = True
        elif tag == "a":
            self._in_a = False
            if self._p_done:
                self.date_text = self._last_a.strip()

    def handle_data(self, data):
        if self._in_p:
            self.text_parts.append(data)
        if self._in_a:
            self._last_a += data


def parse_oembed_tweet(html: str) -> tuple[str, str]:
    p = _TweetParser()
    try:
        p.feed(html)
        p.close()
    except Exception:
        pass
    return "".join(p.text_parts).strip(), p.date_text
