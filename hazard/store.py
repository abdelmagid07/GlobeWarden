"""Turns a batch of reports into history: what is new, what changed, what is gone."""
import hashlib
import json
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime, timedelta

import psycopg
from psycopg.types.json import Jsonb

from hazard.feeds import Lookup, Report

# What Postgres raises when a report itself is bad, as opposed to a lost connection.
BAD_REPORT = (psycopg.DataError, psycopg.IntegrityError, psycopg.InternalError)
MAX_LOOKUPS = 20  # per check, to stay polite to the agencies


@dataclass
class Counts:
    added: int = 0
    changed: int = 0
    withdrawn: int = 0
    problems: list[str] = field(default_factory=list)


def content_hash(r: Report) -> str:
    """A fingerprint of the facts we care about.

    Bookkeeping such as 'updated' is left out: USGS bumps it even when nothing we
    show has changed, and that would fill the history with identical versions.
    """
    facts = [
        r.hazard, r.kind, r.origin, r.title, r.occurred_at.isoformat(),
        r.last_activity_at.isoformat(), r.closed_at and r.closed_at.isoformat(),
        r.review_status, r.alert_level, r.magnitude, r.magnitude_unit, r.depth_km,
        r.location, r.raw.get("geometry"),  # raw geometry holds EONET's full track
    ]
    if r.fingerprint is not None:  # added only when used, so older fingerprints stay valid
        facts.append(r.fingerprint)
    return hashlib.sha256(json.dumps(facts, sort_keys=True).encode()).hexdigest()


def _lock(conn: psycopg.Connection, source: str) -> None:
    # usgs_day and usgs_month write the same events, so they must take turns.
    conn.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", [source])


INSERT_OBSERVATION = """
INSERT INTO observations (run_id, source, source_id, listing, observed_at,
    source_updated_at, occurred_at, last_activity_at, closed_at, hazard, kind, origin,
    title, review_status, alert_level, magnitude, magnitude_unit, depth_km, location,
    content_hash, raw)
VALUES (%(run_id)s, %(source)s, %(source_id)s, 'listed', %(now)s,
    %(source_updated_at)s, %(occurred_at)s, %(last_activity_at)s, %(closed_at)s,
    %(hazard)s, %(kind)s, %(origin)s, %(title)s, %(review_status)s, %(alert_level)s,
    %(magnitude)s, %(magnitude_unit)s, %(depth_km)s,
    ST_GeomFromGeoJSON(%(location)s::text)::geography, %(content_hash)s, %(raw)s)
RETURNING id
"""

# Copies the newest observation into the event summary.
UPSERT_EVENT = """
INSERT INTO events (source, source_id, aliases, latest_observation_id, listing, hazard,
    kind, title, alert_level, magnitude, magnitude_unit, depth_km, occurred_at,
    last_activity_at, closed_at, source_updated_at, location, content_hash,
    first_seen_at, last_seen_at)
SELECT source, source_id, %(aliases)s, id, listing, hazard, kind, title, alert_level,
    magnitude, magnitude_unit, depth_km, occurred_at, last_activity_at, closed_at,
    source_updated_at, location, content_hash, observed_at, observed_at
FROM observations WHERE id = %(id)s
ON CONFLICT (source, source_id) DO UPDATE SET
    aliases = EXCLUDED.aliases, latest_observation_id = EXCLUDED.latest_observation_id,
    listing = EXCLUDED.listing, hazard = EXCLUDED.hazard, kind = EXCLUDED.kind,
    title = EXCLUDED.title, alert_level = EXCLUDED.alert_level,
    magnitude = EXCLUDED.magnitude, magnitude_unit = EXCLUDED.magnitude_unit,
    depth_km = EXCLUDED.depth_km, occurred_at = EXCLUDED.occurred_at,
    last_activity_at = EXCLUDED.last_activity_at, closed_at = EXCLUDED.closed_at,
    source_updated_at = EXCLUDED.source_updated_at, location = EXCLUDED.location,
    content_hash = EXCLUDED.content_hash, last_seen_at = EXCLUDED.last_seen_at,
    missing_polls = 0
"""


def _withdraw(conn, run_id: int, source: str, source_id: str, now: datetime,
              evidence: dict) -> None:
    """Record that a report is gone: a copy of its last version, marked withdrawn."""
    conn.execute("""
        WITH gone AS (
            INSERT INTO observations (run_id, source, source_id, listing, observed_at,
                source_updated_at, occurred_at, last_activity_at, closed_at, hazard, kind,
                origin, title, review_status, alert_level, magnitude, magnitude_unit,
                depth_km, location, content_hash, raw)
            SELECT %s, o.source, o.source_id, 'withdrawn', %s, o.source_updated_at,
                o.occurred_at, o.last_activity_at, o.closed_at, o.hazard, o.kind, o.origin,
                o.title, o.review_status, o.alert_level, o.magnitude, o.magnitude_unit,
                o.depth_km, o.location, 'withdrawn', %s
            FROM events e JOIN observations o ON o.id = e.latest_observation_id
            WHERE e.source = %s AND e.source_id = %s
            RETURNING id)
        UPDATE events SET listing = 'withdrawn', content_hash = 'withdrawn',
            latest_observation_id = gone.id
        FROM gone WHERE source = %s AND source_id = %s
    """, [run_id, now, Jsonb(evidence), source, source_id, source, source_id])


def save_reports(conn: psycopg.Connection, run_id: int, source: str,
                 reports: list[Report], now: datetime) -> Counts:
    counts = Counts()
    with conn.transaction():  # a crash partway through saves nothing
        _lock(conn, source)
        ids = list({a for r in reports for a in r.aliases})
        known = conn.execute(
            "SELECT source_id, aliases, listing, content_hash, source_updated_at,"
            " first_seen_at FROM events"
            " WHERE source = %s AND (aliases && %s OR source_id = ANY(%s))",
            [source, ids, ids]).fetchall()
        by_id = {e["source_id"]: e for e in known}
        by_alias: dict[str, set[str]] = {}
        for e in known:
            for alias in {*e["aliases"], e["source_id"]}:
                by_alias.setdefault(alias, set()).add(e["source_id"])

        claimed: set[str] = set()
        unchanged: list[str] = []
        # Reports whose ID we already use go first, so another can't claim their event.
        for r in sorted(reports, key=lambda r: r.source_id not in by_id):
            matches = {i for a in r.aliases for i in by_alias.get(a, ())} - claimed
            ranked = sorted((by_id[i] for i in matches), key=lambda e: (
                e["listing"] != "listed", e["source_id"] != r.source_id, e["first_seen_at"]))
            event = ranked[0] if ranked else None
            source_id = event["source_id"] if event else r.source_id
            if source_id in claimed:
                continue  # the same report twice in one response
            claimed.add(source_id)

            # The agency joined two events we tracked separately: keep one.
            for extra in ranked[1:]:
                shares_id = extra["source_id"] in r.aliases
                if extra["listing"] == "listed" and shares_id:
                    _withdraw(conn, run_id, source, extra["source_id"], now,
                              {"merged_into": source_id})
                    claimed.add(extra["source_id"])
                    counts.withdrawn += 1

            # A cached reply can be older than what we already have: ignore it.
            stale = (event and event["source_updated_at"] and r.source_updated_at
                     and r.source_updated_at < event["source_updated_at"])
            digest = content_hash(r)
            if stale or (event and event["content_hash"] == digest
                         and set(event["aliases"]) == set(r.aliases)):
                unchanged.append(source_id)
                continue
            if event and event["content_hash"] == digest:  # only its list of IDs changed
                conn.execute("UPDATE events SET aliases = %s WHERE source = %s"
                             " AND source_id = %s", [r.aliases, source, source_id])
                unchanged.append(source_id)
                continue

            try:
                # A nested transaction is a savepoint: a bad report undoes only itself.
                with conn.transaction():
                    row = conn.execute(INSERT_OBSERVATION, {
                        **vars(r), "run_id": run_id, "source": source,
                        "source_id": source_id, "now": now,
                        "location": r.location and json.dumps(r.location),
                        "raw": Jsonb(r.raw),
                        "content_hash": digest}).fetchone()
                    conn.execute(UPSERT_EVENT, {"id": row["id"], "aliases": r.aliases})
            except BAD_REPORT as e:
                counts.problems.append(f"could not save {r.source_id}: {e!r}")
                continue
            if event:
                counts.changed += 1
            else:
                counts.added += 1

        conn.execute("UPDATE events SET last_seen_at = %s, missing_polls = 0"
                     " WHERE source = %s AND source_id = ANY(%s)", [now, source, unchanged])
    return counts


def withdraw_missing(conn: psycopg.Connection, run_id: int, source: str,
                     seen: list[Report], window: timedelta, now: datetime,
                     lookup: Callable[[str], Lookup]) -> int:
    """Only call this after a complete check. Absence alone is not proof."""
    ids = list({a for r in seen for a in r.aliases})
    missing = conn.execute("""
        UPDATE events SET missing_polls = missing_polls + 1
        WHERE source = %s AND listing = 'listed' AND last_activity_at > %s
          AND NOT aliases && %s
        RETURNING source_id, aliases, missing_polls""", [source, now - window, ids]).fetchall()
    # Ask on the 2nd, 4th, 8th... absence: often enough to notice, rarely enough to be polite.
    due = [m for m in missing
           if m["missing_polls"] >= 2 and m["missing_polls"].bit_count() == 1]
    withdrawn = 0
    for event in due[:MAX_LOOKUPS]:
        source_id = event["source_id"]
        # Its first ID may be retired while a newer one is live, so every ID must be gone.
        if any(lookup(alias) != "gone" for alias in event["aliases"]):
            continue
        with conn.transaction():
            _lock(conn, source)
            still_missing = conn.execute(
                "SELECT 1 FROM events WHERE source = %s AND source_id = %s"
                " AND listing = 'listed' AND missing_polls >= 2",
                [source, source_id]).fetchone()
            if still_missing:
                _withdraw(conn, run_id, source, source_id, now, {"lookup": "gone"})
                withdrawn += 1
    return withdrawn
