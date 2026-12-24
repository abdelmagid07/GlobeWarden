from copy import deepcopy
from datetime import UTC, datetime, timedelta

import psycopg
import pytest

from hazard import forecasts, model, space
from hazard.scorecard import match, score
from hazard.store import save_reports

NOW = datetime(2026, 6, 30, tzinfo=UTC)
START = datetime(2026, 1, 1, tzinfo=UTC)


def at(hours):
    return (START + timedelta(hours=hours)).strftime("%Y-%m-%dT%H:%MZ")


def cme(n, start, speed, made=None, due=None, hit=None, link=None, longitude=0.0, half=40.0):
    return {"activityID": f"C{n}", "startTime": at(start), "link": "https://x",
            "linkedEvents": [{"activityID": hit}] if hit else None,
            "cmeAnalyses": [{"isMostAccurate": True, "speed": speed, "longitude": longitude, "latitude": 0.0,
                             "halfAngle": half, "time21_5": at(start + 4), "enlilList": [{
                                 "link": link or f"run-{n}", "modelCompletionTime": at(made or start + 10),
                                 "estimatedShockArrivalTime": at(due or start + 60), "isEarthGB": False}]}]}


def past(count=30):
    """One eruption every 5 days. Faster ones arrive sooner: 80 hours at 500 km/s, 60 at 1000."""
    cmes, shocks = [], []
    for n in range(count):
        speed = (500.0, 1000.0, 707.0)[n % 3]
        trip = {500.0: 80, 1000.0: 60, 707.0: 70}[speed]
        cmes.append(cme(n, n * 120, speed, hit=f"S{n}"))
        shocks.append({"activityID": f"S{n}", "location": "Earth", "eventTime": at(n * 120 + 4 + trip), "linkedEvents": None})
    return cmes, shocks


def said(cmes, shocks):
    found = match(cmes, shocks, NOW)["arrived"]
    model.add_ours(found)
    return [f["ours_error_h"] for f in found]


def test_it_learns_that_faster_eruptions_arrive_sooner():
    errors = said(*past())
    assert errors[:20] == [None] * 20  # nothing until there is enough to learn from
    assert max(abs(e) for e in errors[20:]) < 0.5


def test_nothing_from_the_future_changes_an_earlier_forecast():
    cmes, shocks = past()
    before = said(cmes, shocks)
    shocks[28]["eventTime"] = at(28 * 120 + 150)               # a later trip turns out differently
    revised = deepcopy(cmes[24]["cmeAnalyses"][0]) | {"speed": 3000.0, "enlilList": []}
    cmes[24]["cmeAnalyses"].append(revised)                    # NASA measures one again afterwards
    assert said(cmes, shocks)[:28] == before[:28]


def test_a_shared_simulation_is_read_the_same_before_and_after():
    cmes, shocks = past()
    # One simulation of three eruptions. The first is the fastest, but aimed well away from Earth.
    shared = [cme(50, 4000, 2000.0, made=4020, due=4080, link="both", longitude=120.0),
              cme(51, 4000, 1000.0, made=4020, due=4080, link="both"),
              cme(52, 4000, 500.0, made=4020, due=4080, link="both")]
    waiting = match(cmes + shared, shocks, START + timedelta(hours=4030))["waiting"][0]
    trips = [p for p in match(cmes, shocks, NOW)["arrived"]]
    due, used = model.forecast(waiting, model.fit(trips))
    assert used["eruption"] == "C51"
    shared[2]["linkedEvents"] = [{"activityID": "S"}]          # later, NASA blames the slowest
    shock = {"activityID": "S", "location": "Earth", "eventTime": at(4075), "linkedEvents": None}
    last = match(cmes + shared, [*shocks, shock], NOW)["arrived"][-1]
    assert model.forecast(last, model.fit(trips))[0] == due


def test_scores_do_not_depend_on_row_order():
    cmes, shocks = past()
    # Two eruptions behind one arrival, in one simulation.
    twin = cme(70, 3 * 120 + 2, 800.0, made=3 * 120 + 10, due=3 * 120 + 60, hit="S3", link="run-3")
    assert said([*cmes, twin], shocks) == said([twin, *reversed(cmes)], shocks)


def test_the_range_says_when_there_is_no_clear_winner():
    even = model.difference([5, 1] * 20, [1, 5] * 20)
    assert even["from_h"] < 0 < even["to_h"]
    assert model.difference([9] * 30, [1] * 30)["from_h"] == 8


@pytest.fixture
def filled(conn):
    run = conn.execute("INSERT INTO feed_runs (feed, source) VALUES ('t', 'donki') RETURNING id").fetchone()["id"]
    cmes, shocks = past()
    cmes.append(cme(60, 4000, 1000.0))
    save_reports(conn, run, "donki", [space.parse_cme(c) for c in cmes] + [space.parse_shock(s) for s in shocks], NOW)
    return conn


def test_live_forecasts_are_saved_once_and_never_changed(filled):
    now = START + timedelta(hours=4015)
    assert forecasts.record(filled, now) == 1
    assert forecasts.record(filled, now) == 0
    row = filled.execute("SELECT * FROM model_forecasts").fetchone()
    assert abs(row["due"] - (START + timedelta(hours=4064))) < timedelta(hours=1) and row["learned_from"] == 30
    with pytest.raises(psycopg.errors.RaiseException):
        filled.execute("UPDATE model_forecasts SET due = now()")


def test_only_forecasts_saved_before_the_arrival_count_as_live():
    cmes, shocks = past()
    arrived = START + timedelta(hours=25 * 120 + 64)
    early = {"run-25": {"due": arrived + timedelta(hours=3), "saved_at": arrived - timedelta(hours=9)}}
    late = {"run-25": {"due": arrived, "saved_at": arrived + timedelta(hours=1)}}
    assert [f["ours_h"] for f in score(cmes, shocks, NOW, early)["live"]] == [3]
    assert score(cmes, shocks, NOW, late)["live"] == []
