from datetime import UTC, datetime, timedelta

import httpx
import pytest
from fastapi.testclient import TestClient

from hazard import space
from hazard.api import create_app
from hazard.poller import first_wait
from hazard.scorecard import score, standing_forecast
from hazard.store import save_reports

NOW = datetime(2026, 6, 30, tzinfo=UTC)
START = datetime(2026, 6, 1, tzinfo=UTC)


def at(hours):
    return (START + timedelta(hours=hours)).strftime("%Y-%m-%dT%H:%MZ")


def run(made, due, name=None, glancing=False):
    return {"link": name or f"run-{made}-{due}", "modelCompletionTime": at(made),
            "estimatedShockArrivalTime": None if due is None else at(due), "isEarthGB": glancing}


def cme(*runs, hit=(), start=0, name="C1"):
    return {"activityID": name, "startTime": at(start), "link": "https://x",
            "linkedEvents": [{"activityID": h} for h in hit] or None,
            "cmeAnalyses": [{"isMostAccurate": True, "speed": 500.0, "enlilList": list(runs)}]}


def shock(name, hours, location="Earth"):
    return {"activityID": name, "location": location, "eventTime": at(hours), "linkedEvents": None}


def test_judged_on_the_last_forecast_before_the_arrival():
    c = cme(run(5, 40), run(10, 50), run(70, 60.5), hit=["S"])  # the last one ran after it hit
    card = score([c], [shock("S", 60)], NOW)
    assert [f["error_h"] for f in card["arrived"]] == [-10]


def test_a_simulation_run_afterwards_cannot_erase_the_forecast():
    assert standing_forecast(cme(run(5, 40), run(45, 44)))["id"] == "run-5-40"
    assert standing_forecast(cme(run(5, 40), run(45, None)))["id"] == "run-5-40"


def test_nasa_can_cancel_a_forecast_before_it_is_due():
    assert standing_forecast(cme(run(5, 40), run(10, None))) is None


def test_one_simulation_of_two_eruptions_is_one_forecast():
    shared = run(5, 40, "both")
    nothing = score([cme(shared), cme(shared, name="C2")], [], NOW)
    assert len(nothing["unrecorded"]) == 1
    split = score([cme(shared, hit=["S"]), cme(shared, name="C2", hit=["T"]), cme(shared, name="C3")],
                  [shock("T", 70), shock("S", 42)], NOW)
    # Scored once, on the first shock. The second is neither another score nor a surprise.
    assert [f["error_h"] for f in split["arrived"]] == [-2]
    assert split["unrecorded"] == split["surprises"] == []


def test_arrivals_at_other_spacecraft_do_not_count():
    card = score([cme(run(5, 40), hit=["S"])], [shock("S", 41, "STEREO A")], NOW)
    assert not card["arrived"] and len(card["unrecorded"]) == 1


def test_recent_forecasts_wait_for_an_outcome():
    card = score([cme(run(5, 40))], [], START + timedelta(hours=60))
    assert len(card["waiting"]) == 1 and not card["unrecorded"]


def test_an_arrival_nobody_forecast_is_a_surprise():
    card = score([cme(hit=["S"])], [shock("S", 60)], NOW)
    assert len(card["surprises"]) == 1 and card["timing"] is None


def test_the_simple_guess_never_sees_the_future():
    cmes = [cme(run(24 * i + 1, 24 * i + 50, f"r{i}"), start=24 * i, name=f"C{i}", hit=[f"S{i}"]) for i in range(30)]
    shocks = [shock(f"S{i}", 24 * i + 60) for i in range(30)]
    guesses = [f["guess_error_h"] for f in score(cmes, shocks, NOW)["arrived"]]
    # Trip 22 is the first whose forecast was made after 20 arrivals.
    assert guesses[:22] == [None] * 22 and guesses[22] == pytest.approx(0)


def test_scorecard_from_the_database(conn):
    run_id = conn.execute("INSERT INTO feed_runs (feed, source) VALUES ('t', 'donki') RETURNING id").fetchone()["id"]
    # NASA sends null where there are no analyses or simulations.
    bare = cme(name="C2") | {"cmeAnalyses": None}
    empty = cme(name="C3") | {"cmeAnalyses": [{"enlilList": None}]}
    reports = [space.parse_cme(c) for c in (cme(run(5, 40), hit=["S"]), bare, empty)]
    save_reports(conn, run_id, "donki", reports + [space.parse_shock(shock("S", 46))], datetime.now(UTC))
    i = conn.info
    with TestClient(create_app(f"postgresql://{i.user}:{i.password}@{i.host}:{i.port}/{i.dbname}")) as api:
        card = api.get("/api/scorecard").json()
    assert card["direct"]["arrived"] == 1 and card["arrived"][0]["error_h"] == -6


def test_archive_covers_every_day_once_and_needs_a_real_key(monkeypatch):
    asked = []
    client = httpx.Client(transport=httpx.MockTransport(lambda r: asked.append(r.url) or httpx.Response(200, json=[])))
    monkeypatch.setenv("NASA_API_KEY", "DEMO_KEY")
    assert space.archive_fetch(client, NOW).problems and not asked
    monkeypatch.setenv("NASA_API_KEY", "mine")
    assert not space.archive_fetch(client, NOW).problems
    spans = [(u.params["startDate"], u.params["endDate"]) for u in asked if u.path.endswith("CME")]
    days = [datetime.fromisoformat(d) for span in spans for d in span]
    assert spans[0][0] == "2023-01-01" and spans[-1][1] == "2026-06-01"
    assert all(b - a == timedelta(days=1) for a, b in zip(days[1::2], days[2::2]))
    assert max(b - a for a, b in zip(days[::2], days[1::2])) < timedelta(days=60)


def test_restarting_does_not_repeat_the_archive_download(conn):
    archive = next(f for f in space.SPACE_FEEDS if f.name == "donki_archive")
    assert first_wait(conn, archive) == 0
    conn.execute("INSERT INTO feed_runs (feed, source, status, finished_at) VALUES ('donki_archive', 'donki', 'ok', now())")
    assert first_wait(conn, archive) > 6 * 86400
    assert first_wait(conn, space.SPACE_FEEDS[0]) == 0
