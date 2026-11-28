from __future__ import annotations

import logging
import signal
import time
from functools import partial

from .config import load_settings
from .jobs import connect, run_once
from .safe_fetch import safe_get

log = logging.getLogger("worker")


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    settings = load_settings()
    fetcher = partial(
        safe_get, timeout=settings.fetch_timeout, max_bytes=settings.max_response_bytes
    )

    stop = False

    def _stop(*_):
        nonlocal stop
        stop = True

    signal.signal(signal.SIGINT, _stop)
    signal.signal(signal.SIGTERM, _stop)

    log.info("worker %s started", settings.worker_id)
    conn = None
    while not stop:
        try:
            if conn is None or conn.closed:
                conn = connect(settings)
            result = run_once(conn, settings, fetcher)
            if result is None:
                time.sleep(settings.poll_interval)
            else:
                log.info("job finished: %s", result)
        except Exception:
            log.exception("worker loop error; reconnecting")
            try:
                if conn is not None:
                    conn.close()
            except Exception:
                pass
            conn = None
            time.sleep(settings.poll_interval)
    if conn is not None:
        conn.close()
    log.info("worker stopped")


if __name__ == "__main__":
    main()
