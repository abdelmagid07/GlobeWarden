"""One adapter per feed. Each turns an agency's format into the same Report shape."""
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any, Literal

import httpx

Lookup = Literal["found", "gone", "unknown"]


@dataclass
class Report:
    source_id: str
    aliases: list[str]
    hazard: str
    kind: str
    origin: str
    title: str
    occurred_at: datetime
    last_activity_at: datetime
    location: dict[str, Any] | None  # GeoJSON, longitude first; None if not on Earth
    raw: dict[str, Any]
    source_updated_at: datetime | None = None
    closed_at: datetime | None = None
    review_status: str | None = None
    alert_level: str | None = None
    magnitude: float | None = None
    magnitude_unit: str | None = None
    depth_km: float | None = None
    fingerprint: Any = None  # extra facts whose change makes a new version


@dataclass
class Batch:
    reports: list[Report] = field(default_factory=list)
    problems: list[str] = field(default_factory=list)  # any problem = incomplete


@dataclass
class Feed:
    name: str
    source: str
    every: timedelta
    # An event active this recently must still be in the feed. Slightly shorter than
    # the feed's real window, so events that simply age out are never called missing.
    window: timedelta
    fetch: Callable[[httpx.Client, datetime], Batch]
    lookup: Callable[[httpx.Client, str], Lookup]


@dataclass
class Snapshot:
    """A feed where only the latest state matters, so no history is kept."""
    name: str
    source: str
    every: timedelta
    fetch: Callable[[httpx.Client], dict]


def _parse_all(items: list[dict], parse: Callable[[dict], Report | None]) -> Batch:
    """Parse each item alone, so one malformed report can't lose the rest."""
    batch = Batch()
    for item in items:
        try:
            report = parse(item)
        except (AttributeError, KeyError, TypeError, ValueError, IndexError) as e:
            batch.problems.append(f"unreadable report {item.get('id')}: {e!r}")
            continue
        if report:
            batch.reports.append(report)
    return batch


def _lookup(client: httpx.Client, url: str, params: dict, gone: set[int]) -> Lookup:
    try:
        status = client.get(url, params=params).status_code
    except httpx.HTTPError:
        return "unknown"
    return "gone" if status in gone else "found" if status == 200 else "unknown"


# --- USGS: earthquakes ---

def _ms(value: int) -> datetime:
    return datetime.fromtimestamp(value / 1000, UTC)


def parse_usgs(item: dict) -> Report:
    p = item["properties"]
    lon, lat, depth = item["geometry"]["coordinates"]
    return Report(
        source_id=item["id"],
        aliases=sorted({item["id"], *filter(None, p["ids"].split(","))}),
        # The feed also carries quarry blasts, explosions and ice quakes.
        hazard="earthquake" if p["type"] == "earthquake" else "other_seismic",
        kind=p["type"],
        origin=p["net"],
        title=p["title"],
        occurred_at=_ms(p["time"]),
        last_activity_at=_ms(p["time"]),
        location={"type": "Point", "coordinates": [lon, lat]},
        raw=item,
        source_updated_at=_ms(p["updated"]),
        review_status=p["status"],
        alert_level=p["alert"],
        magnitude=p["mag"],
        magnitude_unit=p["magType"],
        depth_km=depth,
    )


def _usgs_fetch(period: str) -> Callable[[httpx.Client, datetime], Batch]:
    url = f"https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_{period}.geojson"

    def fetch(client: httpx.Client, now: datetime) -> Batch:
        data = client.get(url).raise_for_status().json()
        batch = _parse_all(data["features"], parse_usgs)
        if data["metadata"]["count"] != len(data["features"]):
            batch.problems.append("USGS sent fewer reports than it said it would")
        return batch

    return fetch


def usgs_lookup(client: httpx.Client, source_id: str) -> Lookup:
    url = "https://earthquake.usgs.gov/fdsnws/event/1/query"
    # 409 is how USGS says "this event was deleted".
    return _lookup(client, url, {"format": "geojson", "eventid": source_id}, {404, 409, 410})


# --- EONET: storms, wildfires, icebergs ---

EONET_HAZARDS = {"severeStorms": "storm", "wildfires": "wildfire", "seaLakeIce": "iceberg"}


def parse_eonet(item: dict) -> Report | None:
    category = item["categories"][0]["id"]
    if category not in EONET_HAZARDS:
        return None  # floods come from GDACS
    track = sorted(item["geometry"], key=lambda g: g["date"])
    first, latest = track[0], track[-1]
    return Report(
        source_id=item["id"],
        aliases=[item["id"]],
        hazard=EONET_HAZARDS[category],
        kind=category,
        origin=",".join(sorted(s["id"] for s in item["sources"])),
        title=item["title"],
        # Kept exactly as sent. EONET's GDACS wildfires run 5 hours early (see README).
        occurred_at=datetime.fromisoformat(first["date"]),
        last_activity_at=datetime.fromisoformat(latest["date"]),
        location={"type": latest["type"], "coordinates": latest["coordinates"]},
        raw=item,
        closed_at=datetime.fromisoformat(item["closed"]) if item["closed"] else None,
        magnitude=latest.get("magnitudeValue"),
        magnitude_unit=latest.get("magnitudeUnit"),
    )


def eonet_fetch(client: httpx.Client, now: datetime) -> Batch:
    url = "https://eonet.gsfc.nasa.gov/api/v3/events"
    data = client.get(url, params={"status": "all", "days": 30}).raise_for_status().json()
    return _parse_all(data["events"], parse_eonet)


def eonet_lookup(client: httpx.Client, source_id: str) -> Lookup:
    # EONET answers 500 for an event that doesn't exist, which looks just like a broken
    # server. So absence can't be confirmed, and we never claim a withdrawal.
    return "unknown"


# --- GDACS: floods ---

GDACS = "https://www.gdacs.org/gdacsapi/api/events"
GDACS_LIMIT = 100  # results are cut off here without warning


def _gdacs_time(value: str) -> datetime:
    return datetime.fromisoformat(value).replace(tzinfo=UTC)


def parse_gdacs(item: dict) -> Report:
    p = item["properties"]
    severity = p.get("severitydata") or {}
    return Report(
        source_id=f"{p['eventtype']}{p['eventid']}",
        aliases=[f"{p['eventtype']}{p['eventid']}"],
        hazard="flood",
        kind=p["eventtype"],
        origin=p["source"],
        title=p["name"],
        occurred_at=_gdacs_time(p["fromdate"]),
        last_activity_at=_gdacs_time(p["todate"]),
        location=item["geometry"],
        raw=item,
        source_updated_at=_gdacs_time(p["datemodified"]),
        alert_level=p["alertlevel"],
        magnitude=severity.get("severity"),
        magnitude_unit=severity.get("severityunit") or None,
    )


def gdacs_fetch(client: httpx.Client, now: datetime) -> Batch:
    """Ask one week at a time, so no single answer reaches the 100-result limit."""
    newest: dict[int, dict] = {}
    problems = []
    for weeks_ago in range(5):
        end = now.date() - timedelta(weeks=weeks_ago)
        r = client.get(f"{GDACS}/geteventlist/SEARCH", params={
            "eventlist": "FL",
            "alertlevel": "green;orange;red",
            "fromdate": str(end - timedelta(days=7)),
            "todate": str(end),
        }).raise_for_status()
        items = [] if r.status_code == 204 else r.json()["features"]  # 204 = no floods
        if len(items) >= GDACS_LIMIT:
            problems.append(f"GDACS hit its result limit for the week ending {end}")
        for item in items:  # a long flood appears in several weeks: keep the newest episode
            p = item["properties"]
            seen = newest.get(p["eventid"])
            if not seen or p["episodeid"] > seen["properties"]["episodeid"]:
                newest[p["eventid"]] = item
    batch = _parse_all(list(newest.values()), parse_gdacs)
    batch.problems += problems
    return batch


def gdacs_lookup(client: httpx.Client, source_id: str) -> Lookup:
    params = {"eventtype": source_id[:2], "eventid": source_id[2:]}
    return _lookup(client, f"{GDACS}/geteventdata", params, {404, 410})


FEEDS = [
    # The day feed is quick to notice new quakes; the month feed catches late corrections.
    Feed("usgs_day", "usgs", timedelta(minutes=1), timedelta(hours=23),
         _usgs_fetch("day"), usgs_lookup),
    Feed("usgs_month", "usgs", timedelta(hours=1), timedelta(days=28),
         _usgs_fetch("month"), usgs_lookup),
    Feed("eonet", "eonet", timedelta(minutes=15), timedelta(days=28),
         eonet_fetch, eonet_lookup),
    Feed("gdacs", "gdacs", timedelta(minutes=15), timedelta(days=28),
         gdacs_fetch, gdacs_lookup),
]
