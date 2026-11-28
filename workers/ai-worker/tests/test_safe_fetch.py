import httpx
import pytest

from worker.safe_fetch import (
    BlockedAddressError,
    PermanentFetchError,
    TransientFetchError,
    is_blocked_ip,
    safe_get,
)

PUBLIC = "93.184.216.34"


@pytest.mark.parametrize(
    "addr",
    [
        "127.0.0.1", "10.1.2.3", "192.168.0.10", "172.16.5.5", "169.254.169.254",
        "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "fe80::1", "fc00::1", "::ffff:127.0.0.1",
        "::ffff:10.0.0.1",
    ],
)
def test_blocks_non_public(addr):
    assert is_blocked_ip(addr)


@pytest.mark.parametrize("addr", ["8.8.8.8", PUBLIC, "2606:2800:220:1:248:1893:25c8:1946"])
def test_allows_public(addr):
    assert not is_blocked_ip(addr)


def resolver_for(mapping):
    def _r(host, port):
        return mapping[host]

    return _r


def make_transport(handler, calls=None):
    def _h(request: httpx.Request):
        if calls is not None:
            calls.append(request)
        return handler(request)

    return httpx.MockTransport(_h)


def test_blocks_private_resolution_without_requesting():
    calls = []
    t = make_transport(lambda r: httpx.Response(200, text="x"), calls)
    with pytest.raises(BlockedAddressError):
        safe_get("http://evil.test/", resolver=resolver_for({"evil.test": ["10.0.0.5"]}), transport=t)
    assert calls == []


def test_blocks_if_any_resolved_address_is_private():
    t = make_transport(lambda r: httpx.Response(200, text="x"))
    with pytest.raises(BlockedAddressError):
        safe_get("http://mixed.test/", resolver=resolver_for({"mixed.test": [PUBLIC, "127.0.0.1"]}), transport=t)


def test_blocks_ip_literals_and_metadata_endpoint():
    t = make_transport(lambda r: httpx.Response(200, text="x"))
    for url in ["http://169.254.169.254/latest/meta-data", "http://127.0.0.1/", "http://[::1]/"]:
        with pytest.raises(BlockedAddressError):
            safe_get(url, transport=t)


def test_blocks_bad_scheme_and_port():
    t = make_transport(lambda r: httpx.Response(200, text="x"))
    r = resolver_for({"a.test": [PUBLIC]})
    with pytest.raises(BlockedAddressError):
        safe_get("file:///etc/passwd", resolver=r, transport=t)
    with pytest.raises(BlockedAddressError):
        safe_get("ftp://a.test/", resolver=r, transport=t)
    with pytest.raises(BlockedAddressError):
        safe_get("http://a.test:6379/", resolver=r, transport=t)


def test_redirect_to_private_ip_is_blocked_and_never_requested():
    calls = []

    def handler(req):
        if req.headers["host"] == "pub.test":
            return httpx.Response(302, headers={"location": "http://internal.test/admin"})
        return httpx.Response(200, text="secret")

    r = resolver_for({"pub.test": [PUBLIC], "internal.test": ["127.0.0.1"]})
    with pytest.raises(BlockedAddressError):
        safe_get("http://pub.test/", resolver=r, transport=make_transport(handler, calls))
    assert [c.headers["host"] for c in calls] == ["pub.test"]


def test_redirect_to_ip_literal_metadata_is_blocked():
    def handler(req):
        return httpx.Response(301, headers={"location": "http://169.254.169.254/latest"})

    with pytest.raises(BlockedAddressError):
        safe_get("http://pub.test/", resolver=resolver_for({"pub.test": [PUBLIC]}), transport=make_transport(handler))


def test_follows_public_redirects_and_connects_to_validated_ip():
    seen = []

    def handler(req):
        seen.append((req.url.host, req.headers["host"]))
        if req.url.path == "/a":
            return httpx.Response(302, headers={"location": "/b"})
        return httpx.Response(200, headers={"content-type": "text/html; charset=utf-8"}, text="<title>ok</title>")

    res = safe_get("https://pub.test/a", resolver=resolver_for({"pub.test": [PUBLIC]}), transport=make_transport(handler))
    assert res.url == "https://pub.test/b"
    assert "<title>ok</title>" in res.text
    assert seen == [(PUBLIC, "pub.test"), (PUBLIC, "pub.test")]


def test_too_many_redirects():
    def handler(req):
        return httpx.Response(302, headers={"location": "/loop"})

    with pytest.raises(PermanentFetchError):
        safe_get("http://pub.test/", resolver=resolver_for({"pub.test": [PUBLIC]}), transport=make_transport(handler), max_redirects=3)


def test_response_size_is_capped():
    big = b"a" * 10_000_000

    def handler(req):
        return httpx.Response(200, headers={"content-type": "text/html"}, content=big)

    res = safe_get("http://pub.test/", resolver=resolver_for({"pub.test": [PUBLIC]}), transport=make_transport(handler), max_bytes=1000)
    assert len(res.body) == 1000
    assert res.truncated is True


def test_non_text_content_is_not_downloaded():
    def handler(req):
        return httpx.Response(200, headers={"content-type": "image/png"}, content=b"\x89PNG" * 1000)

    res = safe_get("http://pub.test/i.png", resolver=resolver_for({"pub.test": [PUBLIC]}), transport=make_transport(handler))
    assert res.body == b""


def test_status_classification():
    r = resolver_for({"pub.test": [PUBLIC]})
    with pytest.raises(TransientFetchError):
        safe_get("http://pub.test/", resolver=r, transport=make_transport(lambda q: httpx.Response(503)))
    with pytest.raises(TransientFetchError):
        safe_get("http://pub.test/", resolver=r, transport=make_transport(lambda q: httpx.Response(429)))
    with pytest.raises(PermanentFetchError):
        safe_get("http://pub.test/", resolver=r, transport=make_transport(lambda q: httpx.Response(404)))


def test_timeout_is_transient():
    def handler(req):
        raise httpx.ReadTimeout("slow")

    with pytest.raises(TransientFetchError):
        safe_get("http://pub.test/", resolver=resolver_for({"pub.test": [PUBLIC]}), transport=make_transport(handler))
