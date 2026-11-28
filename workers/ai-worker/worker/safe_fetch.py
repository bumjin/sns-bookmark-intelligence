"""SSRF-safe HTTP GET.

Defences:
  * only http/https on ports 80/443
  * hostname is resolved by us; every resolved address must be globally routable
    (blocks private, loopback, link-local incl. 169.254.x.x, CGNAT, multicast, reserved)
  * the request is sent to the validated IP (with Host header and TLS SNI of the
    original hostname) so DNS rebinding between check and connect is not possible
  * redirects are followed manually and every hop is re-validated
  * response size and total time are bounded
"""

from __future__ import annotations

import ipaddress
import re
import socket
import time
from dataclasses import dataclass
from typing import Callable
from urllib.parse import urljoin, urlsplit

import httpx

# Sites disagree on what they serve to which UA (verified 2026-11):
#  * Meta/Threads only returns OpenGraph tags and resolves /share/ links for crawler-style UAs.
#  * Some sites (e.g. news.hada.io) return 403 to crawler-style UAs.
# Sources pick the UA; general web pages use the browser UA and fall back to the bot UA on 401/403.
BOT_USER_AGENT = "Mozilla/5.0 (compatible; SNSBookmarkIntelligence/0.1; +personal-use)"
BROWSER_USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/131.0 Safari/537.36 (compatible; SNSBookmarkIntelligence/0.1)"
)
USER_AGENT = BOT_USER_AGENT
ALLOWED_PORTS = {80, 443}
TEXT_TYPES = (
    "text/",
    "application/json",
    "application/ld+json",
    "application/xhtml+xml",
    "application/xml",
)
REDIRECT_CODES = {301, 302, 303, 307, 308}


class FetchError(Exception):
    retryable = False


class BlockedAddressError(FetchError):
    """Target resolves to a non-public address or uses a disallowed scheme/port."""


class PermanentFetchError(FetchError):
    def __init__(self, message: str, status: int | None = None):
        super().__init__(message)
        self.status = status


class TransientFetchError(FetchError):
    retryable = True


Resolver = Callable[[str, int], "list[str]"]


def default_resolver(host: str, port: int) -> list[str]:
    infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    return list(dict.fromkeys(i[4][0] for i in infos))


def is_blocked_ip(addr: str) -> bool:
    ip = ipaddress.ip_address(addr.split("%")[0])
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    return (not ip.is_global) or ip.is_multicast


def resolve_public_ip(host: str, port: int, resolver: Resolver) -> str:
    try:
        ipaddress.ip_address(host)
        addrs = [host]
    except ValueError:
        try:
            addrs = resolver(host, port)
        except socket.gaierror as e:
            if e.errno in (getattr(socket, "EAI_NONAME", -2), getattr(socket, "EAI_NODATA", -5)):
                raise PermanentFetchError(f"DNS name not found: {host}") from e
            raise TransientFetchError(f"DNS lookup failed: {host}") from e
    if not addrs:
        raise PermanentFetchError(f"No addresses for {host}")
    for a in addrs:
        if is_blocked_ip(a):
            raise BlockedAddressError(f"Blocked non-public address for {host}")
    return addrs[0]


@dataclass
class FetchResult:
    url: str
    status: int
    content_type: str
    body: bytes
    truncated: bool

    @property
    def text(self) -> str:
        m = re.search(r"charset=([\w-]+)", self.content_type, re.I)
        candidates = [m.group(1)] if m else []
        head = self.body[:2048].decode("ascii", errors="ignore")
        m2 = re.search(r'<meta[^>]+charset=["\']?([\w-]+)', head, re.I)
        if m2:
            candidates.append(m2.group(1))
        candidates.append("utf-8")
        for enc in candidates:
            try:
                return self.body.decode(enc)
            except (LookupError, UnicodeDecodeError):
                continue
        return self.body.decode("utf-8", errors="replace")


def _is_text(content_type: str) -> bool:
    ct = content_type.split(";")[0].strip().lower()
    return ct == "" or ct.startswith(TEXT_TYPES)


def safe_get(
    url: str,
    *,
    resolver: Resolver = default_resolver,
    transport: httpx.BaseTransport | None = None,
    timeout: float = 10.0,
    max_bytes: int = 2_000_000,
    max_redirects: int = 5,
    headers: dict[str, str] | None = None,
) -> FetchResult:
    deadline = time.monotonic() + timeout
    current = url
    with httpx.Client(transport=transport, timeout=timeout, follow_redirects=False) as client:
        for _ in range(max_redirects + 1):
            parts = urlsplit(current)
            if parts.scheme not in ("http", "https") or not parts.hostname:
                raise BlockedAddressError("Only http/https URLs are allowed")
            host = parts.hostname
            port = parts.port or (443 if parts.scheme == "https" else 80)
            if port not in ALLOWED_PORTS:
                raise BlockedAddressError(f"Port {port} is not allowed")
            ip = resolve_public_ip(host, port, resolver)

            ip_host = f"[{ip}]" if ":" in ip else ip
            netloc = ip_host + (f":{parts.port}" if parts.port else "")
            target = parts._replace(netloc=netloc).geturl()
            host_header = host + (f":{parts.port}" if parts.port else "")
            req_headers = {
                "Host": host_header,
                "User-Agent": USER_AGENT,
                "Accept": "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.5",
                "Accept-Language": "en-US,en;q=0.8,ko;q=0.7",
                **(headers or {}),
            }
            try:
                with client.stream(
                    "GET", target, headers=req_headers, extensions={"sni_hostname": host}
                ) as resp:
                    if resp.status_code in REDIRECT_CODES:
                        loc = resp.headers.get("location")
                        if not loc:
                            raise PermanentFetchError("Redirect without Location")
                        current = urljoin(current, loc)
                        continue
                    if resp.status_code == 429 or resp.status_code >= 500:
                        raise TransientFetchError(f"HTTP {resp.status_code}")
                    if resp.status_code >= 400:
                        raise PermanentFetchError(f"HTTP {resp.status_code}", resp.status_code)

                    ctype = resp.headers.get("content-type", "")
                    if not _is_text(ctype):
                        return FetchResult(current, resp.status_code, ctype, b"", False)
                    chunks: list[bytes] = []
                    size = 0
                    truncated = False
                    for chunk in resp.iter_bytes():
                        size += len(chunk)
                        if size > max_bytes:
                            keep = len(chunk) - (size - max_bytes)
                            chunks.append(chunk[:keep])
                            truncated = True
                            break
                        chunks.append(chunk)
                        if time.monotonic() > deadline:
                            raise TransientFetchError("Fetch timed out")
                    return FetchResult(
                        current, resp.status_code, ctype, b"".join(chunks), truncated
                    )
            except httpx.TimeoutException as e:
                raise TransientFetchError("Request timed out") from e
            except httpx.TransportError as e:
                raise TransientFetchError(f"Network error: {type(e).__name__}") from e
        raise PermanentFetchError("Too many redirects")
