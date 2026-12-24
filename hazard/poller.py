"""Checks every feed on its own timer, one thread per feed."""
import logging
import signal
import threading
from datetime import UTC, datetime, timedelta
from pathlib import Path
from tempfile import gettempdir

import httpx
import psycopg
from psycopg.types.json import Jsonb

from hazard import forecasts
from hazard.aurora import AURORA_FEEDS
from hazard.db import connect, migrate
from hazard.dsn import DSN_FEEDS
from hazard.feeds import FEEDS, Feed, Snapshot
from hazard.mars import MARS_FEEDS
from hazard.saturn import SATURN_FEEDS
from hazard.space import SPACE_FEEDS
from hazard.store import save_reports, withdraw_missing

log = logging.getLogger("poller")
RETRY_SECONDS = 60
ALIVE = Path(gettempdir()) / "alive"  # touched after every check, so a server can tell this still works


def run_once(conn: psycopg.Connection, client: httpx.Client, feed: Feed | Snapshot) -> str:
    """One check of one feed. Returns its status, and always records it."""
    # Saved before fetching and outside any transaction, so a crash can't erase it.
    run_id = conn.execute("INSERT INTO feed_runs (feed, source) VALUES (%s, %s) RETURNING id",
                          [feed.name, feed.source]).fetchone()["id"]
    try:
        if isinstance(feed, Snapshot):
            data = feed.fetch(client)
            with conn.transaction():
                conn.execute("INSERT INTO snapshots (name, data, checked_at) VALUES (%s, %s, now())"
                             " ON CONFLICT (name) DO UPDATE SET data = EXCLUDED.data,"
                             " checked_at = EXCLUDED.checked_at", [feed.name, Jsonb(data)])
                conn.execute("UPDATE feed_runs SET finished_at = now(), status = 'ok' WHERE id = %s", [run_id])
            log.info("%s ok", feed.name)
            return "ok"
        batch = feed.fetch(client, datetime.now(UTC))
        now = datetime.now(UTC)
        counts = save_reports(conn, run_id, feed.source, batch.reports, now)
        batch.problems += counts.problems
        if not batch.problems:
            counts.withdrawn += withdraw_missing(
                conn, run_id, feed.source, batch.reports, feed.window, now,
                lambda source_id: feed.lookup(client, source_id))
        status = "incomplete" if batch.problems else "ok"
        conn.execute(
            "UPDATE feed_runs SET finished_at = now(), status = %s, reports_seen = %s,"
            " added = %s, changed = %s, withdrawn = %s, note = %s WHERE id = %s",
            [status, len(batch.reports), counts.added, counts.changed, counts.withdrawn,
             "; ".join(batch.problems)[:2000] or None, run_id])
        log.info("%s %s: %d seen, %d new, %d changed, %d withdrawn", feed.name, status,
                 len(batch.reports), counts.added, counts.changed, counts.withdrawn)
        if feed.source == "donki":
            try:
                forecasts.record(conn, now)
            except Exception:  # our own forecast failing says nothing about NASA's feed
                log.exception("the model couldn't forecast")
        return status
    except Exception as e:  # any failure is recorded, and the next check still happens
        log.warning("%s failed: %r", feed.name, e)
        conn.execute("UPDATE feed_runs SET finished_at = now(), status = 'error', note = %s"
                     " WHERE id = %s", [repr(e)[:2000], run_id])
        return "error"


def first_wait(conn: psycopg.Connection, feed: Feed | Snapshot) -> float:
    """Restarting shouldn't repeat a big, rare download. Frequent feeds start at once."""
    if feed.every < timedelta(days=1):
        return 0
    last = conn.execute("SELECT max(finished_at) AS at FROM feed_runs"
                        " WHERE feed = %s AND status = 'ok'", [feed.name]).fetchone()["at"]
    return max(0, (last + feed.every - datetime.now(UTC)).total_seconds()) if last else 0


def poll_forever(feed: Feed | Snapshot, stop: threading.Event) -> None:
    while not stop.is_set():
        try:
            with connect() as conn, httpx.Client(
                timeout=60, follow_redirects=True, headers={"User-Agent": "heliowatch/0.1"}
            ) as client:
                stop.wait(first_wait(conn, feed))
                failures = 0
                while not stop.is_set():
                    failures = failures + 1 if run_once(conn, client, feed) == "error" else 0
                    ALIVE.touch()
                    wait = feed.every.total_seconds()
                    if failures:  # retry after 1 minute, then 2, 4, 8... up to the usual wait
                        wait = min(wait, RETRY_SECONDS * 2 ** min(failures - 1, 10))
                    stop.wait(wait)
        except psycopg.Error as e:  # can't record this one: the database itself is down
            log.error("%s lost the database: %r", feed.name, e)
            stop.wait(5)


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    with connect() as conn:
        migrate(conn)
    stop = threading.Event()
    for sig in (signal.SIGTERM, signal.SIGINT):
        signal.signal(sig, lambda *_: stop.set())
    threads = [threading.Thread(target=poll_forever, args=(f, stop), name=f.name)
               for f in FEEDS + SPACE_FEEDS + MARS_FEEDS + AURORA_FEEDS + DSN_FEEDS
               + SATURN_FEEDS]
    for t in threads:
        t.start()
    for t in threads:
        t.join()


if __name__ == "__main__":
    main()
