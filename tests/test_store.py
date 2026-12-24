from datetime import UTC, datetime, timedelta

import psycopg
import pytest

from hazard.feeds import Batch, Feed, Report
from hazard.poller import run_once

NOW = datetime.now(UTC)


def quake(id="a", mag=5.0, ids=None, age=timedelta(hours=1), updated=NOW):
    return Report(source_id=id, aliases=ids or [id], hazard="earthquake", kind="earthquake", origin="us",
                  title=f"M {mag}", occurred_at=NOW - age, last_activity_at=NOW - age, magnitude=mag,
                  location={"type": "Point", "coordinates": [10, 20]}, raw={"mag": mag}, source_updated_at=updated)


@pytest.fixture
def poll(conn):
    def go(*reports, problems=(), lookup="gone", fail=None):
        def fetch(client, now):
            if fail:
                raise fail
            return Batch(list(reports), list(problems))
        feed = Feed("usgs_day", "usgs", timedelta(minutes=1), timedelta(hours=23), fetch, lambda c, i: lookup[i] if isinstance(lookup, dict) else lookup)
        return run_once(conn, None, feed)  # the fake feed never touches the network
    return go


def history(conn, id="a"):
    return [(r["listing"], r["magnitude"]) for r in conn.execute(
        "SELECT listing, magnitude FROM observations WHERE source_id = %s ORDER BY id", [id])]


def listed(conn):
    return {r["source_id"] for r in conn.execute("SELECT source_id FROM events WHERE listing = 'listed'")}


def test_same_report_twice_is_saved_once(conn, poll):
    poll(quake()); poll(quake(updated=NOW + timedelta(minutes=1)))
    assert history(conn) == [("listed", 5.0)]


def test_changing_back_is_still_a_change(conn, poll):
    for i, mag in enumerate((5.0, 5.2, 5.0)):
        poll(quake(mag=mag, updated=NOW + timedelta(minutes=i)))
    assert [m for _, m in history(conn)] == [5.0, 5.2, 5.0]


def test_older_cached_reply_is_ignored(conn, poll):
    poll(quake(mag=5.2)); poll(quake(mag=5.0, updated=NOW - timedelta(minutes=5)))
    assert history(conn) == [("listed", 5.2)]


def test_withdrawn_after_two_absences_then_relisted(conn, poll):
    poll(quake()); poll()
    assert len(history(conn)) == 1  # one absence proves nothing
    poll()
    assert history(conn)[-1] == ("withdrawn", 5.0) and listed(conn) == set()
    poll()
    assert len(history(conn)) == 2  # not withdrawn twice
    poll(quake())
    assert history(conn)[-1] == ("listed", 5.0) and listed(conn) == {"a"}


@pytest.mark.parametrize("how", [
    {"lookup": "unknown"}, {"lookup": "found"}, {"problems": ["cut off"]}, {"fail": RuntimeError("down")}])
def test_uncertain_absence_never_withdraws(conn, poll, how):
    poll(quake())
    for _ in range(4):
        poll(**how)
    assert history(conn) == [("listed", 5.0)]


def test_event_that_ages_out_is_not_withdrawn(conn, poll):
    poll(quake(age=timedelta(hours=23, minutes=30)))
    for _ in range(4):
        poll()
    assert listed(conn) == {"a"}


def test_new_main_id_is_the_same_event(conn, poll):
    poll(quake("ci1")); poll(quake("us1", mag=5.1, ids=["ci1", "us1"]))
    poll(quake("us1", mag=5.1, ids=["ci1", "us1"]))
    assert history(conn, "ci1") == [("listed", 5.0), ("listed", 5.1)] and listed(conn) == {"ci1"}


def test_two_events_joined_by_the_agency(conn, poll):
    poll(quake("a"), quake("b"))
    for _ in range(3):
        poll(quake("b", ids=["a", "b"]))
    assert listed(conn) == {"b"} and history(conn, "a") == [("listed", 5.0), ("withdrawn", 5.0)]


def test_one_event_split_by_the_agency(conn, poll):
    poll(quake("a", ids=["a", "b"]))
    for _ in range(3):
        poll(quake("b", mag=3.0), quake("a"))
    assert listed(conn) == {"a", "b"} and len(history(conn, "a")) == 1 and len(history(conn, "b")) == 1


def test_failures_and_incomplete_checks_are_recorded(conn, poll):
    poll(quake(), problems=["cut off"]); poll(fail=RuntimeError("down"))
    rows = conn.execute("SELECT status, note, added FROM feed_runs ORDER BY id").fetchall()
    assert [(r["status"], r["added"]) for r in rows] == [("incomplete", 1), ("error", 0)]
    assert "down" in rows[1]["note"]


def test_observations_cannot_be_edited(conn, poll):
    poll(quake())
    for sql in ("UPDATE observations SET magnitude = 9", "DELETE FROM observations"):
        with pytest.raises(psycopg.errors.RaiseException, match="append-only"):
            conn.execute(sql)


def test_one_unsavable_report_does_not_lose_the_others(conn, poll):
    bad_title, bad_place = quake("b"), quake("c")
    bad_title.title = None
    bad_place.location = {"type": "Point", "coordinates": ["x"]}
    assert poll(bad_title, quake("a"), bad_place, quake("d")) == "incomplete"
    assert listed(conn) == {"a", "d"}


def test_retired_first_id_does_not_mean_withdrawn(conn, poll):
    poll(quake("us1", ids=["ci1", "us1"]))
    for _ in range(3):
        poll(lookup={"us1": "gone", "ci1": "found"})
    assert listed(conn) == {"us1"}
