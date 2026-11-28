import os
import socket
from dataclasses import dataclass


@dataclass(frozen=True)
class Settings:
    database_url: str
    poll_interval: float = 2.0
    max_retries: int = 5
    lease_seconds: int = 120
    backoff_base_seconds: int = 30
    backoff_cap_seconds: int = 3600
    fetch_timeout: float = 10.0
    max_response_bytes: int = 2_000_000
    worker_id: str = ""


def load_settings(env: dict | None = None) -> Settings:
    e = os.environ if env is None else env
    url = e.get("WORKER_DATABASE_URL") or e.get("DATABASE_URL")
    if not url:
        raise RuntimeError("DATABASE_URL (or WORKER_DATABASE_URL) is required")
    return Settings(
        database_url=url,
        poll_interval=float(e.get("WORKER_POLL_INTERVAL_SEC", 2)),
        max_retries=int(e.get("WORKER_MAX_RETRIES", 5)),
        lease_seconds=int(e.get("WORKER_LEASE_SEC", 120)),
        worker_id=f"{socket.gethostname()}:{os.getpid()}",
    )
