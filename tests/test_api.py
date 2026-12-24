from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from hazard.api import create_app
from hazard.feeds import Report
from hazard.store import save_reports

NOW = datetime.now(UTC)


def report(id, mag=5.0, hazard="earthquake", days=1, origin="us", closed=None, lon=10.0, raw=None):
    at = NOW - timedelta(days=days)
    return Report(source_id=id, aliases=[id], hazard=hazard, kind=hazard, origin=origin, title=f"M {mag}",
                  occurred_at=at, last_activity_at=at, closed_at=closed, magnitude=mag,
                  location={"type": "Point", "coordinates": [lon, 20]}, raw=raw or {"properties": {"url": "https://x"}})


@pytest.fixture
def save(conn):
    def go(source, *reports):
        run = conn.execute("INSERT INTO feed_runs (feed, source, status, finished_at)"
                           " VALUES (%s, %s, 'ok', now()) RETURNING id", [source, source]).fetchone()["id"]
        save_reports(conn, run, source, list(reports), datetime.now(UTC))
    return go


@pytest.fixture
def api(conn):
    i = conn.info
    with TestClient(create_app(f"postgresql://{i.user}:{i.password}@{i.host}:{i.port}/{i.dbname}")) as c:
        yield c


def test_map_shows_recent_and_open_events_only(api, save):
    save("usgs", report("new"), report("old", days=10), report("blast", hazard="other_seismic"))
    save("eonet", report("open", hazard="iceberg", days=20), report("done", hazard="storm", days=20, closed=NOW))
    def keys(days):
        return {f["properties"]["key"] for f in api.get(f"/api/events?days={days}").json()["features"]}
    assert keys(7) == {"usgs/new", "eonet/open"}
    assert keys(30) == {"usgs/new", "usgs/old", "eonet/open", "eonet/done"}
    assert api.get("/api/events?days=99").status_code == 422


def test_history_explains_each_change(api, save):
    save("usgs", report("q", 1.22)); save("usgs", report("q", 1.11, lon=10.1))
    body = api.get("/api/events/usgs/q").json()
    newest, first = body["versions"]
    assert first["changes"] == [] and body["url"] == "https://x"
    assert newest["changes"][0] == {"field": "magnitude", "before": 1.22, "after": 1.11}
    assert newest["changes"][1]["field"] == "location" and 10 < newest["changes"][1]["after"] < 11
    save("usgs", report("big", 5.0)); save("usgs", report("big", 5.2))
    assert [c["source_id"] for c in api.get("/api/changes").json()] == ["big"]  # "q" is too small
    assert api.get("/api/events/usgs/nope").status_code == 404


def test_eonet_copies_of_gdacs_are_shown_at_the_right_time(api, save):
    fire = report("f", hazard="wildfire", origin="GDACS", raw={"geometry": [], "sources": []})
    save("eonet", fire)
    shown = datetime.fromisoformat(api.get("/api/events/eonet/f").json()["versions"][0]["occurred_at"])
    assert shown - fire.occurred_at == timedelta(hours=5)


def test_status_flags_late_sources(api, save, conn):
    for feed in ("usgs_day", "usgs_month", "gdacs"):
        conn.execute("INSERT INTO feed_runs (feed, source, status, finished_at) VALUES (%s, 'x', 'ok', now())", [feed])
    conn.execute("UPDATE feed_runs SET finished_at = now() - interval '2 hours' WHERE feed = 'gdacs'")
    late = {s["source"]: s["late"] for s in api.get("/api/status").json()}
    assert (late["usgs"], late["gdacs"], late["eonet"]) == (False, True, True)
    conn.execute("DELETE FROM feed_runs WHERE feed = 'usgs_month'")
    assert {s["source"]: s["late"] for s in api.get("/api/status").json()}["usgs"]  # one of its two is missing
