import base64
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from psycopg.types.json import Jsonb

from hazard import aurora, space
from hazard.api import create_app
from hazard.store import save_reports


def noaa(marks):
    return {"Forecast Time": "2026-12-24T03:56:00Z", "coordinates": [
        [lon, lat, marks.get((lon, lat), 0)] for lon in range(360) for lat in range(-90, 91)]}


def test_map_is_packed_north_to_south_from_180_west():
    grid = base64.b64decode(aurora.pack(noaa({(180, 90): 7, (0, 65): 40, (359, -90): 9}))["grid"])
    assert len(grid) == 360 * 181
    assert grid[0] == 7 and grid[25 * 360 + 180] == 40 and grid[180 * 360 + 179] == 9


def test_a_map_of_another_shape_is_refused():
    with pytest.raises(ValueError):
        aurora.pack({"Forecast Time": "x", "coordinates": [[0, 0, 1]]})


def test_api_gives_the_map_and_only_slots_not_yet_over(conn):
    now = datetime.now(UTC)
    run = conn.execute("INSERT INTO feed_runs (feed, source) VALUES ('t', 'noaa') RETURNING id").fetchone()["id"]
    slots = [space.parse_kp({"time_tag": (now + timedelta(hours=h)).replace(tzinfo=None, microsecond=0).isoformat(),
                             "kp": kp, "observed": "predicted"}) for h, kp in ((6, 5.0), (-1, 4.0), (-4, 9.0))]
    save_reports(conn, run, "noaa", slots, now)
    i = conn.info
    with TestClient(create_app(f"postgresql://{i.user}:{i.password}@{i.host}:{i.port}/{i.dbname}")) as api:
        before = api.get("/api/aurora").json()
        conn.execute("INSERT INTO snapshots VALUES ('aurora', %s, now())", [Jsonb({"for": "x", "grid": "AA=="})])
        after = api.get("/api/aurora").json()
    assert before["map"] is None and [s["kp"] for s in before["slots"]] == [4.0, 5.0]
    assert after["map"]["grid"] == "AA=="
