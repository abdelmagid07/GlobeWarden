from datetime import UTC, datetime, timedelta

import httpx
import pytest
from fastapi.testclient import TestClient

from hazard import mars
from hazard.api import create_app, mars_arrivals
from hazard.poller import run_once

NOW = datetime(2026, 12, 24, tzinfo=UTC)


def photo(across, up, hour):
    return {"across": across, "up": up, "taken": f"2026-12-23T{hour:02}:00:00Z", "small": f"{across}/{up}/{hour}"}


def names(photos):
    return [p["small"] for p in photos]


def test_only_the_newest_photo_of_each_direction():
    assert names(mars.different_views([photo(10, 0, 1), photo(12, 2, 5), photo(90, 0, 3)])) == ["12/2/5", "90/0/3"]
    # 355 and 5 degrees are neighbours, not opposite ends.
    assert len(mars.different_views([photo(355, 0, 1), photo(5, 0, 2)])) == 1


def test_the_newest_then_landscapes_before_ground():
    assert names(mars.different_views([photo(0, -60, 9), photo(90, -60, 8), photo(50, -5, 1)], count=2)) == ["0/-60/9", "50/-5/1"]


def persy(filter_name="ZCAM_L0_RGB", az="10.0", kind="Full"):
    return {"image_files": {"small": "s", "large": "l"}, "date_taken_utc": "2026-12-23T19:35:37.517", "sol": 2077,
            "sample_type": kind, "camera": {"filter_name": filter_name}, "extended": {"mastAz": az, "mastEl": "1"}}


def test_perseverance_keeps_only_full_color_photos():
    images = [persy(), persy("ZCAM_L6_442NM"), persy(kind="Thumbnail"), persy(az="UNK")]
    client = httpx.Client(transport=httpx.MockTransport(lambda _: httpx.Response(200, json={"images": images})))
    found = mars.perseverance_photos(client)
    assert len(found) == 1 and found[0]["taken"] == "2026-12-23T19:35:37Z"


def test_a_failed_check_keeps_the_last_good_copy(conn):
    answers = [{"sol": 1}, ValueError("NASA sent no usable photos")]

    def fetch(_):
        a = answers.pop(0)
        if isinstance(a, Exception):
            raise a
        return a
    feed = mars.Snapshot("curiosity", "mars", timedelta(hours=2), fetch)
    assert [run_once(conn, None, feed) for _ in range(2)] == ["ok", "error"]
    i = conn.info
    with TestClient(create_app(f"postgresql://{i.user}:{i.password}@{i.host}:{i.port}/{i.dbname}")) as api:
        body = api.get("/api/mars").json()
    assert body["rovers"][0]["name"] == "Curiosity" and body["rovers"][0]["sol"] == 1
    assert body["arrivals"] == []


def test_mars_arrivals_use_the_latest_simulation():
    def run(made, *impacts, link="r"):
        return {"modelCompletionTime": made, "link": link, "impactList": [
            {"location": place, "arrivalTime": at, "isGlancingBlow": True} for place, at in impacts]}

    def eruption(name, *runs):
        return {"source_id": name, "raw": {"cmeAnalyses": [{"enlilList": list(runs)}]}}
    hit = run("2026-12-23T05:00Z", ("Mars", "2026-12-28T06:00Z"), ("Juno", "2026-12-30T06:00Z"))
    due = mars_arrivals([eruption("A", hit), eruption("B", hit)], NOW)
    assert len(due) == 1 and due[0]["arrives"].day == 28
    dropped = run("2026-12-23T09:00Z", link="later")
    assert mars_arrivals([eruption("A", hit, dropped)], NOW) == []
    assert mars_arrivals([{"source_id": "C", "raw": {"cmeAnalyses": None}}], NOW) == []
    assert mars_arrivals([eruption("A", hit)], NOW + timedelta(days=9)) == []


def test_no_photos_is_an_error():
    with pytest.raises(ValueError):
        mars._some([])
