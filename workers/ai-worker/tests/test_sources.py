import json

import pytest

from worker.html_meta import parse_oembed_tweet, parse_page_meta
from worker.safe_fetch import FetchResult, PermanentFetchError, TransientFetchError
from worker.sources import ItemRef, pick_source

HTML = """<!doctype html><html lang="ko"><head>
<meta charset="utf-8"><title>Fallback title</title>
<meta property="og:title" content="  Claude Code &amp; MCP  ">
<meta property="og:description" content="MCP 서버 연결 방법">
<meta property="og:image" content="/img/thumb.png">
<meta property="og:site_name" content="Example Blog">
<meta name="author" content="Kim">
<meta property="article:published_time" content="2024-05-01T10:00:00Z">
<link rel="canonical" href="https://example.com/post">
</head><body><meta property="og:title" content="IGNORED"><h1>x</h1></body></html>"""


def res(url, body: str, ctype="text/html; charset=utf-8"):
    return FetchResult(url, 200, ctype, body.encode(), False)


def test_parse_page_meta():
    m = parse_page_meta(HTML, "https://example.com/post")
    assert m["title"] == "Claude Code & MCP"
    assert m["description"] == "MCP 서버 연결 방법"
    assert m["thumbnail"] == "https://example.com/img/thumb.png"
    assert m["author"] == "Kim"
    assert m["language"] == "ko"
    assert m["canonical"] == "https://example.com/post"


def test_parse_page_meta_survives_garbage_and_rejects_js_urls():
    assert parse_page_meta("<<<not html", "https://a.com")["title"] is None
    m = parse_page_meta('<meta property="og:image" content="javascript:alert(1)">', "https://a.com")
    assert m["thumbnail"] is None


def test_web_source():
    item = ItemRef("1", "https://example.com/post", "WEB")
    md = pick_source("WEB", lambda u, **kw: res(u, HTML)).fetch(item)
    assert md.title == "Claude Code & MCP"
    assert md.author_name == "Kim"
    assert md.language == "ko"
    assert md.published_at is not None


def test_web_source_non_text_returns_empty():
    item = ItemRef("1", "https://example.com/a.png", "WEB")
    md = pick_source("WEB", lambda u, **kw: FetchResult(u, 200, "image/png", b"", False)).fetch(item)
    assert md.title is None


OEMBED = {
    "author_name": "Foo Bar",
    "author_url": "https://twitter.com/foo",
    "html": '<blockquote class="twitter-tweet"><p lang="en" dir="ltr">MCP is great<br>really <a href="https://t.co/x">pic.twitter.com/x</a></p>&mdash; Foo Bar (@foo) <a href="https://twitter.com/foo/status/1">May 1, 2024</a></blockquote>',
}


def test_parse_oembed_tweet():
    text, date = parse_oembed_tweet(OEMBED["html"])
    assert text.startswith("MCP is great\nreally")
    assert date == "May 1, 2024"


def test_x_source_uses_oembed():
    item = ItemRef("1", "https://x.com/foo/status/1", "X")
    seen = []

    def fetcher(u, **kw):
        seen.append(u)
        return res(u, json.dumps(OEMBED), "application/json")

    md = pick_source("X", fetcher).fetch(item)
    assert "publish.twitter.com/oembed" in seen[0]
    assert md.author_name == "Foo Bar"
    assert md.title.startswith("MCP is great")
    assert md.published_at.year == 2024


def test_x_source_falls_back_to_url_when_blocked():
    item = ItemRef("1", "https://x.com/foo/status/1", "X")

    def fetcher(u, **kw):
        if "oembed" in u:
            raise PermanentFetchError("HTTP 404")
        return res(u, "<html><head><title>X</title><meta property='og:title' content='X'></head></html>")

    md = pick_source("X", fetcher).fetch(item)
    assert md.title is None
    assert md.author_name == "@foo"
    assert md.author_url == "https://x.com/foo"


def test_x_source_propagates_transient_errors():
    item = ItemRef("1", "https://x.com/foo/status/1", "X")

    def fetcher(u, **kw):
        raise TransientFetchError("HTTP 503")

    with pytest.raises(TransientFetchError):
        pick_source("X", fetcher).fetch(item)


def test_threads_source():
    item = ItemRef("1", "https://threads.com/@bar/post/ABC", "THREADS")
    html = '<html><head><meta property="og:title" content="Bar Kim (@bar) on Threads"><meta property="og:description" content="오늘 MCP 써봄"></head></html>'
    md = pick_source("THREADS", lambda u, **kw: res(u, html)).fetch(item)
    assert md.author_name == "Bar Kim"
    assert md.title == "오늘 MCP 써봄"
    assert md.author_url == "https://www.threads.com/@bar"


def test_threads_source_login_wall_falls_back():
    item = ItemRef("1", "https://threads.com/@bar/post/ABC", "THREADS")

    def fetcher(u, **kw):
        raise PermanentFetchError("HTTP 403")

    md = pick_source("THREADS", fetcher).fetch(item)
    assert md.title is None and md.author_name == "@bar"


# --- per-source User-Agent, Threads short links, tweet titles ---

from worker.safe_fetch import BOT_USER_AGENT, BROWSER_USER_AGENT  # noqa: E402
from worker.sources import clean_tweet_title, content_hash, threads_canonical  # noqa: E402


def test_web_source_uses_browser_ua_and_falls_back_to_bot_on_403():
    item = ItemRef("1", "https://example.com/post", "WEB")
    uas = []

    def fetcher(u, headers=None):
        uas.append(headers["User-Agent"])
        if headers["User-Agent"] == BROWSER_USER_AGENT:
            raise PermanentFetchError("HTTP 403", 403)
        return res(u, HTML)

    md = pick_source("WEB", fetcher).fetch(item)
    assert uas == [BROWSER_USER_AGENT, BOT_USER_AGENT]
    assert md.title == "Claude Code & MCP"


def test_web_source_does_not_retry_other_permanent_errors():
    item = ItemRef("1", "https://example.com/post", "WEB")
    calls = []

    def fetcher(u, headers=None):
        calls.append(u)
        raise PermanentFetchError("HTTP 404", 404)

    with pytest.raises(PermanentFetchError):
        pick_source("WEB", fetcher).fetch(item)
    assert len(calls) == 1


THREADS_HTML = """<html><head>
<meta property="og:title" content="박준일 (@pbl.junil) on Threads">
<meta property="og:description" content="주말에 앱 미리 써보실 분">
<meta property="og:url" content="https://www.threads.com/@pbl.junil/post/DgRIS9DEegB">
</head></html>"""


def test_threads_share_link_resolves_canonical_with_bot_ua():
    item = ItemRef("1", "https://threads.com/share/_0gKOrTMj", "THREADS")
    seen = []

    def fetcher(u, headers=None):
        seen.append(headers["User-Agent"])
        return FetchResult("https://www.threads.com/@pbl.junil/post/DgRIS9DEegB?xmt=x", 200, "text/html", THREADS_HTML.encode(), False)

    md = pick_source("THREADS", fetcher).fetch(item)
    assert seen == [BOT_USER_AGENT]
    assert md.canonical_url == "https://threads.com/@pbl.junil/post/DgRIS9DEegB"
    assert md.source_id == "DgRIS9DEegB"
    assert md.author_name == "박준일"
    assert md.author_url == "https://www.threads.com/@pbl.junil"
    assert md.title == "주말에 앱 미리 써보실 분"


def test_threads_canonical_post_url_is_not_reported_as_change():
    item = ItemRef("1", "https://threads.com/@pbl.junil/post/DgRIS9DEegB", "THREADS")
    md = pick_source("THREADS", lambda u, **kw: res(u, THREADS_HTML)).fetch(item)
    assert md.canonical_url is None


def test_threads_canonical_matches_ts_normalizer_format():
    assert threads_canonical("https://www.threads.net/@a.b/post/Xy_1-z?xmt=1") == (
        "https://threads.com/@a.b/post/Xy_1-z",
        "Xy_1-z",
    )
    assert threads_canonical("https://www.threads.com/share/abc") is None
    assert threads_canonical("https://example.com/@a/post/1") is None
    # value produced by packages/schemas normalizeUrl for the same input
    assert content_hash("https://threads.com/@a.b/post/Xy_1-z") == (
        "e08bdc309a393fd57e900f62a8d8e8fa79f3d67351b27dcfac5449b2d410c283"
    )


@pytest.mark.parametrize(
    "text,expected",
    [
        ("Four more years. pic.twitter.com/bAJE6Vom", "Four more years."),
        ("hello https://t.co/abc123", "hello"),
        ("see pic.x.com/abc and more", "see  and more"),
        ("pic.twitter.com/only", "pic.twitter.com/only"),
        ("no links here", "no links here"),
    ],
)
def test_clean_tweet_title(text, expected):
    assert clean_tweet_title(text) == expected
