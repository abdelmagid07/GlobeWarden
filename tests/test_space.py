from datetime import UTC, datetime, timedelta

import httpx
import pytest
from fastapi.testclient import TestClient

from hazard import space
from hazard.api import create_app
from hazard.store import save_reports

NOW = datetime.now(UTC)


def iso(hours):
    return (NOW + timedelta(hours=hours)).strftime("%Y-%m-%dT%H:%MZ")


def cme(arrives=30.0, speed=500.0, model=-5):
    run = {"modelCompletionTime": iso(model), "estimatedShockArrivalTime": iso(arrives), "isEarthGB": True}
    old = {"isMostAccurate": False, "speed": 300.0, "enlilList": []}
    return {"activityID": "C1", "startTime": iso(-40), "linkedEvents": None, "link": "https://x",
            "cmeAnalyses": [{"isMostAccurate": True, "speed": speed, "enlilList": [run]}, old]}


@pytest.fixture
def save(conn):
    def go(*reports):
        run = conn.execute("INSERT INTO feed_runs (feed, source) VALUES ('t', 't') RETURNING id").fetchone()["id"]
        counts = save_reports(conn, run, "t", list(reports), datetime.now(UTC))
        assert not counts.problems
        return counts.added, counts.changed
    return go


def test_a_revised_arrival_prediction_is_a_new_version(save):
    assert save(space.parse_cme(cme())) == (1, 0)
    assert save(space.parse_cme(cme())) == (0, 0)
    assert save(space.parse_cme(cme(arrives=36))) == (0, 1)


def test_kp_prediction_then_outcome_are_both_kept(conn, save):
    slot = {"time_tag": "2026-12-25T03:00:00", "kp": 5.0, "observed": "predicted", "noaa_scale": "G1"}
    save(space.parse_kp(slot))
    save(space.parse_kp({**slot, "kp": 3.33, "observed": "observed", "noaa_scale": None}))
    rows = conn.execute("SELECT magnitude, review_status FROM observations ORDER BY id").fetchall()
    assert [tuple(r.values()) for r in rows] == [(5.0, "predicted"), (3.33, "observed")]


def test_asteroid_pass_that_shifts_past_midnight_is_the_same_pass(save):
    row = {"des": "2026 YO", "cd": "2026-Dec-24 23:58", "dist": "0.01", "fullname": " (2026 YO) "}
    r = space.parse_approach(row)
    assert r.title == "2026 YO" and r.magnitude == pytest.approx(3.892, abs=0.001)
    assert save(r) == (1, 0)
    assert save(space.parse_approach({**row, "cd": "2026-Dec-25 00:03"})) == (0, 1)


def test_fireball_directions_and_missing_position():
    row = {"date": "2026-10-04 03:14:45", "impact-e": "0.18", "lat": "41.8", "lat-dir": "S", "lon": "173.1", "lon-dir": "W"}
    assert space.parse_fireball(row).location["coordinates"] == [-173.1, -41.8]
    assert space.parse_fireball({**row, "lat": None}).location is None


def test_sentry_only_withdraws_what_jpl_says_it_removed():
    def look(code, body):
        c = httpx.Client(transport=httpx.MockTransport(lambda _: httpx.Response(code, json=body)))
        return space.sentry_lookup(c, "IMP:99942")
    assert look(200, {"error": "specified object removed", "removed": "2021-02-21"}) == "gone"
    assert look(200, {"summary": {}}) == "found"
    assert look(400, {"message": "invalid designation"}) == "unknown"


def test_nasa_key_never_appears_in_an_error(monkeypatch):
    monkeypatch.setenv("NASA_API_KEY", "secret-key")
    sent = []
    c = httpx.Client(transport=httpx.MockTransport(lambda r: sent.append(r) or httpx.Response(429)))
    with pytest.raises(httpx.HTTPStatusError) as e:
        space.SPACE_FEEDS[0].fetch(c, NOW)
    assert sent[0].headers["x-api-key"] == "secret-key" and "secret-key" not in repr(e.value)


def test_eruptions_need_a_known_direction(conn, save):
    placed, unplaced = cme(), cme()
    placed["cmeAnalyses"][0] |= {"longitude": 12.0, "latitude": -5.0, "halfAngle": 30.0, "time21_5": iso(-36)}
    unplaced["activityID"] = "C2"
    save(space.parse_cme(placed), space.parse_cme(unplaced))
    i = conn.info
    with TestClient(create_app(f"postgresql://{i.user}:{i.password}@{i.host}:{i.port}/{i.dbname}")) as api:
        found = api.get("/api/eruptions").json()
    assert [e["id"] for e in found] == ["C1"] and found[0]["arrives"] and found[0]["longitude"] == 12.0


def test_space_summary(conn, save):
    def kp(hours, value, state):
        at = (NOW + timedelta(hours=hours)).replace(tzinfo=None).isoformat()
        return space.parse_kp({"time_tag": at, "kp": value, "observed": state})
    save(space.parse_cme(cme()), kp(-6, 4.0, "observed"), kp(-3, 2.0, "observed"),
         kp(-4, 7.0, "predicted"), kp(9, 5.0, "predicted"))  # the first is over, so it can't be the peak
    i = conn.info
    with TestClient(create_app(f"postgresql://{i.user}:{i.password}@{i.host}:{i.port}/{i.dbname}")) as api:
        body = api.get("/api/space").json()
        assert body["kp_now"]["magnitude"] == 2.0 and body["kp_peak"]["magnitude"] == 5.0
        assert body["arrivals"][0]["speed"] == 500.0 and body["arrivals"][0]["glancing"]
        assert body["asteroid"] is None
        assert api.get("/api/events?days=30").json()["features"] == []  # not on Earth
    save(space.parse_cme(cme(arrives=-1)))
    with TestClient(create_app(f"postgresql://{i.user}:{i.password}@{i.host}:{i.port}/{i.dbname}")) as api:
        assert api.get("/api/space").json()["arrivals"] == []  # already due


BULLETIN = """:Product: 3-Day Forecast
:Issued: 2026 Dec 31 0035 UTC

NOAA Kp index breakdown Dec 31-Jan 02 2027

             Dec 31       Jan 01       Jan 02
00-03UT       5.00 (G1)    3.67         2.67         
03-06UT       4.67 (G1)    3.67         3.00         

Rationale: G1 (Minor) storms are likely.
"""


def test_written_forecast_is_read_across_new_year():
    slots = space.bulletin_slots(BULLETIN)
    assert len(slots) == 6
    assert slots[0] == {"time_tag": "2026-12-31T00:00:00", "kp": 5.0, "observed": "predicted", "noaa_scale": "G1"}
    assert slots[-1] == {"time_tag": "2027-01-02T03:00:00", "kp": 3.0, "observed": "predicted", "noaa_scale": None}


def kp_from(items, bulletin):
    def answer(request):
        return httpx.Response(200, json=items) if request.url.path.endswith(".json") else bulletin
    with httpx.Client(transport=httpx.MockTransport(answer)) as client:
        return space.kp_fetch(client, datetime(2026, 12, 31, 3, 20, tzinfo=UTC))


def test_a_hole_in_the_kp_feed_is_filled_without_replacing_its_values():
    items = [{"time_tag": "2027-01-01T00:00:00", "kp": 1.0, "observed": "predicted", "noaa_scale": None}]
    batch = kp_from(items, httpx.Response(200, text=BULLETIN))
    found = {r.source_id: r.magnitude for r in batch.reports}
    assert not batch.problems
    assert found["KP:2027-01-01T00:00:00"] == 1.0 and found["KP:2026-12-31T03:00:00"] == 4.67
    assert "KP:2026-12-31T00:00:00" not in found  # already over, so not a prediction any more
    broken = kp_from(items, httpx.Response(200, text="Maintenance"))
    assert broken.problems and len(broken.reports) == 1
