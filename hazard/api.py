"""Read-only web API. The globe gets everything it shows from here."""
import json
import os
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from threading import Lock
from typing import Annotated, Any

import psycopg
from fastapi import FastAPI, HTTPException, Query, Request, Response
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool, PoolTimeout

from hazard import forecasts
from hazard.feeds import FEEDS
from hazard.mars import MARS_FEEDS
from hazard.scorecard import score, standing_forecast
from hazard.space import SPACE_FEEDS, best_analysis

EARTH = ["earthquake", "wildfire", "storm", "flood", "iceberg"]

# What a visitor would call a change. Order is display order.
COMPARED = ["magnitude", "depth_km", "alert_level", "review_status", "kind", "title"]

# EONET's copies of GDACS events run 5 hours early (see README). The saved history keeps
# what EONET sent; only what we display is corrected.
SHIFT = """CASE WHEN o.source = 'eonet' AND 'GDACS' = ANY(string_to_array(o.origin, ','))
           THEN interval '5 hours' ELSE interval '0' END"""

VERSIONS = f"""
SELECT o.id, o.source, o.source_id, o.listing, o.observed_at, o.source_updated_at,
    o.occurred_at + {SHIFT} AS occurred_at, o.last_activity_at + {SHIFT} AS last_activity_at,
    o.closed_at, o.hazard, o.kind, o.origin, o.title, o.review_status, o.alert_level,
    o.magnitude, o.magnitude_unit, o.depth_km,
    ST_AsGeoJSON(o.location, 4)::json AS location,
    ST_Distance(o.location, p.location) / 1000 AS moved_km,
    p.id AS previous_id, p.listing AS old_listing, p.closed_at AS old_closed_at,
    {", ".join(f"p.{c} AS old_{c}" for c in COMPARED)}
FROM observations o
LEFT JOIN LATERAL (
    SELECT * FROM observations p
    WHERE p.source = o.source AND p.source_id = o.source_id AND p.id < o.id
    ORDER BY p.id DESC LIMIT 1) p ON true
"""


def describe(row: dict[str, Any]) -> dict[str, Any]:
    """One saved version, with what differs from the version before it."""
    changes = []
    if row["previous_id"]:
        if row["listing"] != row["old_listing"]:
            changes.append({"field": "listing", "before": row["old_listing"],
                            "after": row["listing"]})
        changes += [{"field": c, "before": row[f"old_{c}"], "after": row[c]}
                    for c in COMPARED if row[c] != row[f"old_{c}"]]
        if (row["moved_km"] or 0) >= 0.1:
            changes.append({"field": "location", "before": None,
                            "after": round(row["moved_km"], 1)})
        if row["closed_at"] and not row["old_closed_at"]:
            changes.append({"field": "closed", "before": None, "after": row["closed_at"]})
    # A USGS title only repeats the magnitude and place, so don't report it twice.
    if len(changes) > 1:
        changes = [c for c in changes if c["field"] != "title"]
    hidden = ("old_", "previous_id", "moved_km")
    return {k: v for k, v in row.items() if not k.startswith(hidden)} | {"changes": changes}


def official_url(source: str, raw: dict[str, Any]) -> str | None:
    if source == "eonet":
        url = raw["sources"][0]["url"] if raw.get("sources") else None
    else:
        url = raw.get("properties", {}).get("url")
        url = url.get("report") if isinstance(url, dict) else url
    return url if url and url.startswith(("https://", "http://")) else None


SCORE_FOR = timedelta(minutes=10)  # how long one calculation is reused


def earth_arrivals(eruptions: list[dict], after: datetime | None) -> list[dict]:
    """NASA's current prediction for each eruption due at Earth, optionally only future ones."""
    arrivals = []
    for e in eruptions:
        # The same rule the scorecard uses, so the countdown is the forecast we later score.
        forecast = standing_forecast(e["raw"])
        if forecast and (after is None or forecast["due"] > after):
            arrivals.append({
                "source_id": e["source_id"], "left_sun": e["time"], "arrives": forecast["due"],
                "speed": best_analysis(e["raw"]).get("speed"), "glancing": forecast["glancing"],
                "url": e["raw"].get("link"), "simulation": forecast["id"]})
    return sorted(arrivals, key=lambda a: a["arrives"])


def mars_arrivals(eruptions: list[dict], now: datetime) -> list[dict]:
    """Eruptions NASA's latest simulations expect at Mars."""
    due = {}
    for e in eruptions:
        runs = [r for a in e["raw"].get("cmeAnalyses") or [] for r in a.get("enlilList") or []
                if r.get("modelCompletionTime")]
        last = max(runs, key=lambda r: datetime.fromisoformat(r["modelCompletionTime"]), default={})
        for hit in last.get("impactList") or []:
            if hit["location"] == "Mars" and (at := datetime.fromisoformat(hit["arrivalTime"])) > now:
                # One simulation can follow several eruptions, but they arrive as one.
                due[last.get("link") or e["source_id"]] = {
                    "source_id": e["source_id"], "arrives": at, "glancing": bool(hit.get("isGlancingBlow"))}
    return sorted(due.values(), key=lambda a: a["arrives"])


def create_app(database_url: str | None = None) -> FastAPI:
    pool = ConnectionPool(
        database_url or os.environ["DATABASE_URL"], min_size=1, max_size=8, timeout=5, open=False,
        # Every session is read-only, so no bug here can alter the history. JIT is off because Postgres
        # overestimates the scorecard's query and spends longer compiling it than running it.
        kwargs={"row_factory": dict_row, "options": "-c default_transaction_read_only=on"
                                                    " -c statement_timeout=5000 -c jit=off"})

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        pool.open()
        yield
        pool.close()

    app = FastAPI(title="Heliowatch API", lifespan=lifespan)
    app.add_middleware(GZipMiddleware, minimum_size=1000)

    @app.exception_handler(PoolTimeout)
    @app.exception_handler(psycopg.OperationalError)
    def database_down(_: Request, __: Exception) -> JSONResponse:
        return JSONResponse({"detail": "The database is unavailable"}, status_code=503)

    @app.get("/api/events")
    def events(response: Response, days: Annotated[int, Query(ge=1, le=30)] = 7) -> dict:
        """Current hazards as GeoJSON: recently active, or still open according to EONET."""
        response.headers["Cache-Control"] = "public, max-age=30"
        with pool.connection() as conn:
            rows = conn.execute(f"""
                SELECT e.source, e.source_id, e.hazard, e.title, e.magnitude, e.magnitude_unit,
                    e.depth_km, e.closed_at IS NOT NULL AS ended,
                    e.last_activity_at + {SHIFT} AS time,
                    ST_AsGeoJSON(e.location, 4) AS location
                FROM events e JOIN observations o ON o.id = e.latest_observation_id
                WHERE e.listing = 'listed' AND e.hazard = ANY(%s)
                  AND (e.last_activity_at > now() - %s
                       OR (e.source = 'eonet' AND e.closed_at IS NULL))
            """, [EARTH, timedelta(days=days)]).fetchall()
        return {"type": "FeatureCollection", "features": [
            {"type": "Feature", "geometry": json.loads(r.pop("location")),
             "properties": {"key": f"{r['source']}/{r['source_id']}", **r}} for r in rows]}

    @app.get("/api/events/{source}/{source_id}")
    def event(source: str, source_id: str) -> dict:
        """One event with every version we saved, newest first."""
        with pool.connection() as conn:
            rows = conn.execute(f"{VERSIONS} WHERE o.source = %s AND o.source_id = %s"
                                " ORDER BY o.id DESC LIMIT 200", [source, source_id]).fetchall()
            if not rows:
                raise HTTPException(404, "No such event")
            # The last listed version holds the agency's data; a withdrawn row holds only proof.
            raw = conn.execute(
                "SELECT raw FROM observations WHERE source = %s AND source_id = %s"
                " AND listing = 'listed' ORDER BY id DESC LIMIT 1",
                [source, source_id]).fetchone()["raw"]
        track = []
        if source == "eonet":
            points = [g for g in raw["geometry"] if g["type"] == "Point"]
            track = [g["coordinates"] for g in sorted(points, key=lambda g: g["date"])]
        return {"versions": [describe(r) for r in rows], "track": track,
                "url": official_url(source, raw)}

    @app.get("/api/changes")
    def changes(response: Response, limit: Annotated[int, Query(ge=1, le=50)] = 20) -> list[dict]:
        """The latest revisions. Earthquakes under M2.5 are left out: few people feel them,
        and their constant small corrections would bury everything else."""
        response.headers["Cache-Control"] = "public, max-age=30"
        with pool.connection() as conn:
            rows = conn.execute(f"{VERSIONS} WHERE p.id IS NOT NULL AND o.hazard = ANY(%s)"
                                " AND (o.hazard <> 'earthquake'"
                                "      OR greatest(o.magnitude, p.magnitude) >= 2.5)"
                                " ORDER BY o.id DESC LIMIT %s", [EARTH, limit * 3]).fetchall()
        described = [describe(r) for r in rows]
        return [d for d in described if d["changes"]][:limit]

    @app.get("/api/space")
    def space(response: Response) -> dict:
        """What the Sun and passing asteroids mean for Earth right now."""
        response.headers["Cache-Control"] = "public, max-age=60"
        now = datetime.now(UTC)
        latest = ("SELECT o.source_id, o.title, o.magnitude, o.review_status, o.occurred_at AS time,"
                  " o.raw FROM events e JOIN observations o ON o.id = e.latest_observation_id"
                  " WHERE e.listing = 'listed' AND e.hazard = %s AND e.occurred_at BETWEEN %s AND %s")
        day = timedelta(days=1)
        with pool.connection() as conn:
            kp = conn.execute(latest, ["geomagnetic", now - day, now + 3 * day]).fetchall()
            flare = conn.execute(f"{latest} ORDER BY o.magnitude DESC NULLS LAST LIMIT 1",
                                 ["solar_flare", now - 7 * day, now]).fetchone()
            eruptions = conn.execute(latest, ["solar_eruption", now - 10 * day, now]).fetchall()
            passes = conn.execute(f"{latest} ORDER BY o.magnitude LIMIT 1",
                                  ["asteroid_pass", now, now + 7 * day]).fetchone()

        def brief(row: dict | None) -> dict | None:
            return row and {k: row[k] for k in ("source_id", "title", "magnitude", "time")}

        seen = [r for r in kp if r["review_status"] != "predicted"]
        # Measurements can lag by hours, so a prediction may outlive its 3-hour slot.
        ahead = [r for r in kp if r["review_status"] == "predicted" and r["time"] > now - timedelta(hours=3)]
        return {
            "kp_now": brief(max(seen, key=lambda r: r["time"], default=None)),
            "kp_peak": brief(max(ahead, key=lambda r: r["magnitude"], default=None)),
            "flare": brief(flare),
            "asteroid": brief(passes),
            "arrivals": earth_arrivals(eruptions, now)}

    @app.get("/api/eruptions")
    def eruptions(response: Response) -> list[dict]:
        """Recent solar eruptions whose direction is known, for the solar system view."""
        response.headers["Cache-Control"] = "public, max-age=60"
        now = datetime.now(UTC)
        with pool.connection() as conn:
            rows = conn.execute(
                "SELECT o.source_id, o.occurred_at AS time, o.raw FROM events e"
                " JOIN observations o ON o.id = e.latest_observation_id"
                " WHERE e.listing = 'listed' AND e.hazard = 'solar_eruption'"
                " AND e.occurred_at > %s ORDER BY e.occurred_at", [now - timedelta(days=7)]).fetchall()
            ours = forecasts.saved(conn)
        arrivals = {a["source_id"]: a for a in earth_arrivals(rows, None)}
        found = []
        for r in rows:
            a = best_analysis(r["raw"])
            # Some are measured from one viewpoint only, so NASA can't say where they went.
            if any(a.get(k) is None for k in ("longitude", "latitude", "speed", "halfAngle", "time21_5")):
                continue
            hit = arrivals.get(r["source_id"])
            found.append({
                "id": r["source_id"], "left_sun": r["time"], "longitude": a["longitude"],
                "latitude": a["latitude"], "half_angle": a["halfAngle"], "speed": a["speed"],
                "tenth_au_at": datetime.fromisoformat(a["time21_5"]),
                "arrives": hit and hit["arrives"], "glancing": bool(hit and hit["glancing"]),
                "ours": ours[hit["simulation"]]["due"] if hit and hit["simulation"] in ours else None,
                "url": r["raw"].get("link")})
        return found

    @app.get("/api/aurora")
    def aurora(response: Response) -> dict:
        """NOAA's live aurora map, and its forecast of magnetic activity for the coming nights.
        The browser works out what that means for a place, so nobody's location comes here."""
        response.headers["Cache-Control"] = "public, max-age=300"
        with pool.connection() as conn:
            row = conn.execute("SELECT data, checked_at FROM snapshots WHERE name = 'aurora'").fetchone()
            slots = conn.execute(
                "SELECT occurred_at AS time, magnitude AS kp FROM events WHERE listing = 'listed'"
                " AND hazard = 'geomagnetic' AND occurred_at > now() - interval '3 hours'"
                " ORDER BY occurred_at").fetchall()
        return {"map": row and row["data"], "checked_at": row and row["checked_at"], "slots": slots}

    @app.get("/api/signals")
    def signals(response: Response) -> dict:
        """Spacecraft in contact with NASA's antennas. "at" is when NASA says this was true."""
        response.headers["Cache-Control"] = "public, max-age=30"
        with pool.connection() as conn:
            row = conn.execute("SELECT data FROM snapshots WHERE name = 'dsn'").fetchone()
        return row["data"] if row else {"at": None, "contacts": []}

    @app.get("/api/saturn")
    def saturn(response: Response) -> dict:
        """Where Saturn's moons are, hour by hour."""
        response.headers["Cache-Control"] = "public, max-age=3600"
        with pool.connection() as conn:
            row = conn.execute("SELECT data FROM snapshots WHERE name = 'saturn_moons'").fetchone()
        return row["data"] if row else {"start": None, "moons": {}}

    @app.get("/api/mars")
    def mars(response: Response) -> dict:
        """Both rovers' latest photos and positions, and eruptions on their way to Mars."""
        response.headers["Cache-Control"] = "public, max-age=300"
        now = datetime.now(UTC)
        with pool.connection() as conn:
            rovers = conn.execute("SELECT name, data, checked_at FROM snapshots WHERE name = ANY(%s)"
                                  " ORDER BY name DESC", [[f.name for f in MARS_FEEDS]]).fetchall()
            eruptions = conn.execute(
                "SELECT o.source_id, o.raw FROM events e JOIN observations o ON o.id = e.latest_observation_id"
                " WHERE e.listing = 'listed' AND e.hazard = 'solar_eruption' AND e.occurred_at > %s",
                [now - timedelta(days=14)]).fetchall()
        return {"rovers": [{"name": r["name"].capitalize(), "checked_at": r["checked_at"], **r["data"]} for r in rovers],
                "arrivals": mars_arrivals(eruptions, now)}

    saved: dict[str, Any] = {}
    scoring = Lock()

    @app.get("/api/scorecard")
    def scorecard(response: Response) -> dict:
        """How NASA's past forecasts of arrivals at Earth turned out."""
        response.headers["Cache-Control"] = "public, max-age=600"
        now = datetime.now(UTC)
        with scoring:  # it takes seconds, so visitors arriving together share one calculation
            if not saved or now - saved["at"] > SCORE_FOR:
                with pool.connection() as conn:
                    (cmes, shocks), ours = forecasts.history(conn), forecasts.saved(conn)
                saved.update(at=now, card=score(cmes, shocks, now, ours))
            return saved["card"]

    @app.get("/api/status")
    def status() -> list[dict]:
        """How fresh each agency's data is."""
        with pool.connection() as conn:
            rows = conn.execute("SELECT feed, max(finished_at) AS at FROM feed_runs"
                                " WHERE status IN ('ok', 'incomplete') GROUP BY 1").fetchall()
        last = {r["feed"]: r["at"] for r in rows}
        now = datetime.now(UTC)
        sources: dict[str, dict] = {}
        for f in FEEDS + SPACE_FEEDS:
            s = sources.setdefault(f.source, {"source": f.source, "last_success": None, "late": False})
            at = last.get(f.name)
            # One late feed makes its source late, even if the source's others are fine.
            s["late"] |= at is None or now - at > f.every * 3
            s["last_success"] = max(filter(None, [s["last_success"], at]), default=None)
        return list(sources.values())

    return app
