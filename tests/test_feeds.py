import re
from datetime import UTC, datetime

import httpx

from hazard import feeds

NOW = datetime(2026, 12, 24, tzinfo=UTC)
QUAKE = {"type": "Feature", "id": "us1", "geometry": {"type": "Point", "coordinates": [-115.1, 32.4, 7.5]},
         "properties": {"mag": None, "place": "x", "time": 1798070392440, "updated": 1798070604551,
                        "status": "automatic", "net": "us", "ids": ",us1,ci9,", "alert": None,
                        "magType": None, "type": "quarry blast", "title": "M ? - x"}}


def client(handler):
    return httpx.Client(transport=httpx.MockTransport(handler))


def flood(eventid, episode=1):
    return {"type": "Feature", "geometry": {"type": "Point", "coordinates": [15, -4]}, "properties": {
        "eventtype": "FL", "eventid": eventid, "episodeid": episode, "name": f"Flood ep {episode}",
        "source": "GLOFAS", "alertlevel": "Green", "fromdate": "2026-12-20T01:00:00",
        "todate": "2026-12-23T01:00:00", "datemodified": "2026-12-23T02:00:00"}}


def test_usgs_keeps_all_ids_and_separates_blasts():
    r = feeds.parse_usgs(QUAKE)
    assert r.aliases == ["ci9", "us1"] and r.hazard == "other_seismic"
    assert r.location["coordinates"] == [-115.1, 32.4] and r.depth_km == 7.5 and r.magnitude is None


def test_usgs_short_or_unreadable_reply_is_incomplete():
    body = {"metadata": {"count": 3}, "features": [QUAKE, {"id": "bad"}]}
    batch = feeds._usgs_fetch("day")(client(lambda _: httpx.Response(200, json=body)), NOW)
    assert len(batch.reports) == 1 and len(batch.problems) == 2


def test_null_ids_only_lose_that_report():
    broken = {**QUAKE, "id": "us2", "properties": {**QUAKE["properties"], "ids": None}}
    batch = feeds._parse_all([broken, QUAKE], feeds.parse_usgs)
    assert [r.source_id for r in batch.reports] == ["us1"] and len(batch.problems) == 1


def test_eonet_uses_latest_position_and_skips_floods():
    def item(cat):
        return {"id": "E1", "title": "T", "closed": None, "categories": [{"id": cat}], "sources": [{"id": "JTWC"}],
                "geometry": [{"date": "2026-12-23T06:00:00Z", "type": "Point", "coordinates": [2, 2]},
                             {"date": "2026-12-22T06:00:00Z", "type": "Point", "coordinates": [1, 1]}]}
    r = feeds.parse_eonet(item("severeStorms"))
    assert r.location["coordinates"] == [2, 2] and r.occurred_at.day == 22 and r.last_activity_at.day == 23
    assert feeds.parse_eonet(item("floods")) is None


def test_gdacs_204_is_a_successful_empty_answer():
    batch = feeds.gdacs_fetch(client(lambda _: httpx.Response(204)), NOW)
    assert batch.reports == [] and batch.problems == []


def test_gdacs_at_the_limit_is_incomplete():
    body = {"features": [flood(i) for i in range(100)]}
    assert feeds.gdacs_fetch(client(lambda _: httpx.Response(200, json=body)), NOW).problems


def test_gdacs_keeps_the_newest_episode():
    episodes = iter([1, 5, 3, 2, 4])
    batch = feeds.gdacs_fetch(client(lambda _: httpx.Response(200, json={"features": [flood(7, next(episodes))]})), NOW)
    assert [r.title for r in batch.reports] == ["Flood ep 5"]


def test_lookups_only_say_gone_when_certain():
    def status(code):
        return client(lambda _: httpx.Response(code))
    assert [feeds.usgs_lookup(status(c), "x") for c in (200, 404, 409, 500)] == ["found", "gone", "gone", "unknown"]
    assert [feeds.gdacs_lookup(status(c), "FL1") for c in (200, 404, 500)] == ["found", "gone", "unknown"]
    assert feeds.eonet_lookup(status(500), "x") == "unknown"
