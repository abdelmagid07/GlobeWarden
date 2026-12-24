"""Feeds for hazards from beyond Earth: the Sun, asteroids and fireballs."""
import os
import re
from datetime import UTC, date, datetime, timedelta
from typing import Any

import httpx

from hazard.feeds import Batch, Feed, Lookup, Report, _parse_all

LUNAR_DISTANCES_PER_AU = 149_597_870.7 / 384_400


def _time(value: str | None) -> datetime | None:
    """These feeds mix '...Z' with times that are UTC but don't say so."""
    if not value or value == "Unk":
        return None
    at = datetime.fromisoformat(value)
    return at if at.tzinfo else at.replace(tzinfo=UTC)


def cannot_confirm(client: httpx.Client, source_id: str) -> Lookup:
    return "unknown"


# --- NASA DONKI: solar eruptions, and shocks arriving at Earth and spacecraft ---

def best_analysis(cme: dict) -> dict[str, Any]:
    """The measurement NASA currently trusts most."""
    analyses = cme.get("cmeAnalyses") or []
    trusted = [a for a in analyses if a.get("isMostAccurate")]
    return (trusted or analyses or [{}])[-1]


def parse_cme(item: dict) -> Report:
    links = sorted(e["activityID"] for e in item.get("linkedEvents") or [])
    # Everything NASA might revise, including each prediction of when it reaches Earth.
    measured = [[a.get("speed"), a.get("latitude"), a.get("longitude"), a.get("halfAngle"),
                 a.get("isMostAccurate"),
                 sorted([r["modelCompletionTime"], r.get("estimatedShockArrivalTime") or "",
                         str(r.get("isEarthGB"))] for r in a.get("enlilList") or [])]
                for a in item.get("cmeAnalyses") or []]
    return Report(
        source_id=item["activityID"], aliases=[item["activityID"]],
        hazard="solar_eruption", kind="CME", origin=item.get("catalog") or "DONKI",
        title="Solar eruption", occurred_at=_time(item["startTime"]),
        last_activity_at=_time(item["startTime"]), location=None, raw=item,
        magnitude=best_analysis(item).get("speed"), magnitude_unit="km/s",
        fingerprint=[measured, links])


def parse_shock(item: dict) -> Report:
    return Report(
        source_id=item["activityID"], aliases=[item["activityID"]],
        hazard="solar_shock", kind="IPS", origin=item.get("catalog") or "DONKI",
        title=f"Solar shock at {item['location']}", occurred_at=_time(item["eventTime"]),
        last_activity_at=_time(item["eventTime"]), location=None, raw=item,
        fingerprint=sorted(e["activityID"] for e in item.get("linkedEvents") or []))


def _donki_items(client: httpx.Client, kind: str, start: date, end: date) -> list[dict]:
    # The key goes in a header: a failed request's URL is saved in feed_runs.
    r = client.get(f"https://api.nasa.gov/DONKI/{kind}",
                   params={"startDate": str(start), "endDate": str(end)},
                   headers={"X-Api-Key": os.environ.get("NASA_API_KEY") or "DEMO_KEY"})
    r.raise_for_status()
    return r.json() if r.content else []


def _donki(kind: str, parse):
    def fetch(client: httpx.Client, now: datetime) -> Batch:
        return _parse_all(_donki_items(client, kind, (now - timedelta(days=30)).date(),
                                       (now + timedelta(days=1)).date()), parse)
    return fetch


ARCHIVE_FROM = date(2023, 1, 1)
ARCHIVE_STEP = timedelta(days=60)  # NASA's limit per request


def archive_fetch(client: httpx.Client, now: datetime) -> Batch:
    """Everything older than the 30 days checked above: past forecasts to score, and
    arrivals NASA linked to an eruption long after the fact."""
    if (os.environ.get("NASA_API_KEY") or "DEMO_KEY") == "DEMO_KEY":
        return Batch([], ["The archive needs your own NASA key"])
    whole = Batch([], [])
    start, last = ARCHIVE_FROM, (now - timedelta(days=29)).date()
    while start <= last:
        end = min(start + ARCHIVE_STEP - timedelta(days=1), last)
        for kind, parse in (("CME", parse_cme), ("IPS", parse_shock)):
            part = _parse_all(_donki_items(client, kind, start, end), parse)
            whole.reports += part.reports
            whole.problems += part.problems
        start += ARCHIVE_STEP
    return whole


# --- NOAA space weather: flares, and how disturbed Earth's magnetic field is ---

NOAA = "https://services.swpc.noaa.gov"


def parse_flare(item: dict) -> Report:
    began = _time(item["begin_time"])
    size = item.get("max_class") or item["begin_class"]
    return Report(
        source_id=f"FLR:{item['begin_time']}", aliases=[f"FLR:{item['begin_time']}"],
        hazard="solar_flare", kind=size[0], origin="NOAA GOES", title=f"{size} solar flare",
        occurred_at=began, last_activity_at=_time(item.get("max_time")) or began,
        closed_at=_time(item.get("end_time")), location=None, raw=item,
        magnitude=item.get("max_xrlong"), magnitude_unit="W/m2")


def parse_kp(item: dict) -> Report:
    """One 3-hour slot. It is saved first as a prediction, then again as what happened."""
    at = _time(item["time_tag"])
    return Report(
        source_id=f"KP:{item['time_tag']}", aliases=[f"KP:{item['time_tag']}"],
        hazard="geomagnetic", kind="Kp", origin="NOAA SWPC", title="Geomagnetic activity",
        occurred_at=at, last_activity_at=at, location=None, raw=item,
        review_status=item["observed"], alert_level=item.get("noaa_scale"),
        magnitude=item["kp"], magnitude_unit="Kp")


def _noaa(path: str, parse):
    def fetch(client: httpx.Client, now: datetime) -> Batch:
        return _parse_all(client.get(f"{NOAA}/{path}").raise_for_status().json(), parse)
    return fetch


def bulletin_slots(text: str) -> list[dict]:
    """The Kp table in NOAA's written 3-day forecast, in the shape its data feed uses."""
    year = int(re.search(r"^:Issued: (\d{4})", text, re.M)[1])
    head, table = re.search(r"^NOAA Kp index breakdown.*\n\s*\n(.+)\n((?:\d\d-\d\dUT.*\n?)+)", text, re.M).groups()
    days = [datetime.strptime(f"{year} {d}", "%Y %b %d") for d in re.findall(r"[A-Z][a-z]{2} \d{1,2}", head)]
    # A forecast issued in late December runs into the next year.
    days = [d if d >= days[0] else d.replace(year=year + 1) for d in days]
    slots = []
    for row in table.splitlines():
        cells = re.findall(r"(\d+\.\d+)(?: \((G\d)\))?", row)
        if len(cells) != len(days) or not days:
            raise ValueError(f"unexpected row {row!r}")
        slots += [{"time_tag": (day + timedelta(hours=int(row[:2]))).isoformat(), "kp": float(kp),
                   "observed": "predicted", "noaa_scale": scale or None}
                  for day, (kp, scale) in zip(days, cells)]
    return sorted(slots, key=lambda s: s["time_tag"])


def kp_fetch(client: httpx.Client, now: datetime) -> Batch:
    """For hours after midnight UTC the data feed skips the whole current day, though the
    written forecast covers it. Fill only that hole, so the data feed wins where it has a value."""
    r = client.get(f"{NOAA}/products/noaa-planetary-k-index-forecast.json").raise_for_status()
    items = r.json()
    batch = _parse_all(items, parse_kp)
    start = now.replace(hour=now.hour // 3 * 3, minute=0, second=0, microsecond=0, tzinfo=None)
    have = {i.get("time_tag") for i in items}
    if all((start + timedelta(hours=3 * n)).isoformat() in have for n in range(8)):
        return batch
    try:
        text = client.get(f"{NOAA}/text/3-day-forecast.txt").raise_for_status().text
        extra = [s for s in bulletin_slots(text) if s["time_tag"] not in have and s["time_tag"] >= start.isoformat()]
    except (httpx.HTTPError, TypeError, AttributeError, ValueError) as e:
        batch.problems.append(f"no written forecast to fill the gap: {e!r}")
        return batch
    batch.reports += [parse_kp(s) for s in extra]
    return batch


# --- NASA JPL: asteroids passing Earth, possible future impacts, and fireballs ---

JPL = "https://ssd-api.jpl.nasa.gov"


def parse_approach(item: dict) -> Report:
    at = datetime.strptime(item["cd"], "%Y-%b-%d %H:%M").replace(tzinfo=UTC)
    # The date can shift as the orbit is refined, so neighbouring days are the same pass.
    days = [f"CA:{item['des']}@{(at + timedelta(days=d)).date()}" for d in (0, -1, 1)]
    return Report(
        source_id=days[0], aliases=days, hazard="asteroid_pass", kind="close approach",
        origin="JPL CNEOS", title=(item.get("fullname") or item["des"]).strip(" ()"),
        occurred_at=at, last_activity_at=at, location=None, raw=item,
        magnitude=round(float(item["dist"]) * LUNAR_DISTANCES_PER_AU, 3),
        magnitude_unit="lunar distances")


def parse_risk(item: dict) -> Report:
    first_year = datetime(int(item["range"].split("-")[0]), 1, 1, tzinfo=UTC)
    return Report(
        source_id=f"IMP:{item['des']}", aliases=[f"IMP:{item['des']}"], hazard="impact_risk",
        kind="possible impact", origin="JPL Sentry", title=item["fullname"].strip(" ()"),
        occurred_at=first_year, last_activity_at=first_year, location=None, raw=item,
        magnitude=float(item["ps_cum"]), magnitude_unit="Palermo scale",
        fingerprint=[item["ip"], item["range"], item["n_imp"]])


def parse_fireball(item: dict) -> Report:
    at = _time(item["date"])
    location = None
    if item["lat"] and item["lon"]:
        location = {"type": "Point", "coordinates": [
            float(item["lon"]) * (-1 if item["lon-dir"] == "W" else 1),
            float(item["lat"]) * (-1 if item["lat-dir"] == "S" else 1)]}
    return Report(
        source_id=f"FB:{item['date']}", aliases=[f"FB:{item['date']}"], hazard="fireball",
        kind="fireball", origin="JPL CNEOS", title="Fireball", occurred_at=at,
        last_activity_at=at, location=location, raw=item,
        magnitude=float(item["impact-e"]), magnitude_unit="kilotons")


def _jpl_table(path: str, params, parse):
    def fetch(client: httpx.Client, now: datetime) -> Batch:
        data = client.get(f"{JPL}/{path}", params=params(now)).raise_for_status().json()
        rows = [dict(zip(data["fields"], row)) for row in data.get("data") or []]
        batch = _parse_all(rows, parse)
        if int(data["count"]) != len(rows):
            batch.problems.append("JPL sent fewer rows than it said it would")
        return batch
    return fetch


def sentry_fetch(client: httpx.Client, now: datetime) -> Batch:
    data = client.get(f"{JPL}/sentry.api").raise_for_status().json()
    batch = _parse_all(data["data"], parse_risk)
    if int(data["count"]) != len(data["data"]):
        batch.problems.append("JPL sent fewer objects than it said it would")
    return batch


def sentry_lookup(client: httpx.Client, source_id: str) -> Lookup:
    """JPL says outright when it has ruled out an asteroid's possible impacts."""
    try:
        r = client.get(f"{JPL}/sentry.api", params={"des": source_id.removeprefix("IMP:")})
        data = r.json()
    except (httpx.HTTPError, ValueError):
        return "unknown"
    if "removed" in data:
        return "gone"
    return "found" if r.status_code == 200 and "summary" in data else "unknown"


HOUR = timedelta(hours=1)
SPACE_FEEDS = [
    # Get a free NASA key: the shared demo key allowed only 10 requests when we checked.
    Feed("donki_cme", "donki", 2 * HOUR, 28 * 24 * HOUR, _donki("CME", parse_cme), cannot_confirm),
    Feed("donki_shock", "donki", 2 * HOUR, 28 * 24 * HOUR, _donki("IPS", parse_shock), cannot_confirm),
    # No window: being missing from the archive never withdraws anything.
    Feed("donki_archive", "donki", 7 * 24 * HOUR, timedelta(0), archive_fetch, cannot_confirm),
    Feed("noaa_flares", "noaa", HOUR / 12, 6 * 24 * HOUR,
         _noaa("json/goes/primary/xray-flares-7-day.json", parse_flare), cannot_confirm),
    Feed("noaa_kp", "noaa", HOUR / 4, 6 * 24 * HOUR, kp_fetch, cannot_confirm),
    Feed("jpl_approaches", "jpl", 3 * HOUR, 6 * 24 * HOUR,
         _jpl_table("cad.api", lambda now: {
             "date-min": str((now - timedelta(days=7)).date()),
             "date-max": str((now + timedelta(days=60)).date()),
             "dist-max": "0.05", "fullname": "true", "diameter": "true"}, parse_approach),
         cannot_confirm),
    Feed("jpl_sentry", "jpl", 6 * HOUR, 24 * HOUR, sentry_fetch, sentry_lookup),
    Feed("jpl_fireballs", "jpl", 6 * HOUR, 360 * 24 * HOUR,
         _jpl_table("fireball.api", lambda now: {
             "date-min": str((now - timedelta(days=365)).date())}, parse_fireball),
         cannot_confirm),
]
