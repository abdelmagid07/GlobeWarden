"""Reads past forecasts from the database, and saves the model's own before their outcome."""
import json
import logging
from datetime import datetime
from functools import partial

import psycopg
from psycopg.types.json import Jsonb

from hazard import model
from hazard.scorecard import match

log = logging.getLogger(__name__)

# Only the fields scoring needs: the full reports run to tens of megabytes.
CMES = """
SELECT o.source_id AS "activityID", o.raw->>'startTime' AS "startTime", o.raw->>'link' AS link,
    o.raw->'linkedEvents' AS "linkedEvents", (
    SELECT jsonb_agg(jsonb_build_object(
        'speed', a->'speed', 'longitude', a->'longitude', 'latitude', a->'latitude',
        'halfAngle', a->'halfAngle', 'time21_5', a->'time21_5', 'enlilList', (
            SELECT jsonb_agg(jsonb_build_object(
                'link', r->'link', 'modelCompletionTime', r->'modelCompletionTime',
                'estimatedShockArrivalTime', r->'estimatedShockArrivalTime', 'isEarthGB', r->'isEarthGB'))
            FROM jsonb_path_query(a, '$.enlilList[*] ? (@.modelCompletionTime != null)') r)))
    FROM jsonb_path_query(o.raw, '$.cmeAnalyses[*]') a
) AS "cmeAnalyses"
FROM events e JOIN observations o ON o.id = e.latest_observation_id
WHERE e.listing = 'listed' AND e.hazard = 'solar_eruption'
"""
SHOCKS = """
SELECT o.source_id AS "activityID", o.raw->>'location' AS location, o.raw->>'eventTime' AS "eventTime"
FROM events e JOIN observations o ON o.id = e.latest_observation_id
WHERE e.listing = 'listed' AND e.hazard = 'solar_shock'
"""


def history(conn: psycopg.Connection) -> tuple[list[dict], list[dict]]:
    return conn.execute(CMES).fetchall(), conn.execute(SHOCKS).fetchall()


def saved(conn: psycopg.Connection) -> dict[str, dict]:
    """The model's own forecasts, by the NASA simulation each one answers."""
    rows = conn.execute("SELECT simulation, due, saved_at FROM model_forecasts WHERE model = %s", [model.NAME])
    return {r["simulation"]: r for r in rows}


def record(conn: psycopg.Connection, now: datetime) -> int:
    """Forecast every eruption NASA expects that we haven't answered yet. Rows are never changed."""
    found = match(*history(conn), now)
    done = saved(conn)
    new = [f for f in found["waiting"] if f["due"] > now and f["id"] not in done]
    trips = [t for t in found["arrived"] if model.usable(t["measured"])]
    if not new or len(trips) < model.ENOUGH:
        return 0
    numbers = model.fit(trips)
    count = 0
    for f in new:
        if not (said := model.forecast(f, numbers)):
            continue
        due, used = said
        count += 1
        conn.execute(
            "INSERT INTO model_forecasts (model, simulation, eruption, due, inputs, numbers, learned_from)"
            " VALUES (%s, %s, %s, %s, %s, %s, %s) ON CONFLICT DO NOTHING",
            [model.NAME, f["id"], used["eruption"], due, Jsonb(used, dumps=partial(json.dumps, default=str)), numbers, len(trips)])
    log.info("model: %d new forecasts, learned from %d trips", count, len(trips))
    return count
