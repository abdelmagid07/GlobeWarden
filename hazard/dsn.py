"""Which spacecraft NASA's Deep Space Network is in contact with, and how far away they are.

The network's feed changes every few seconds but no longer says how far away anything is, so
distances come from JPL Horizons. Those change slowly, so they are asked for once an hour.
"""
import logging
import xml.etree.ElementTree as ET
from datetime import UTC, datetime, timedelta

import httpx

from hazard import horizons
from hazard.feeds import Snapshot

SITE = "https://eyes.nasa.gov/dsn"
# Tests, maintenance, radar and radio astronomy, which share the feed with spacecraft.
NOT_SPACECRAFT = {"DSN", "DSS", "CASS", "ATOT", "EGS", "GBRA", "GSSR", "GVRT", "HCRA", "RFC", "RSTS", "SGP", "TEST", "VLBI"}
ON_MARS = {76, 168}  # the rovers: Horizons has no recent path for them, but Mars will do
LOOKUPS = 8          # new distances per check. JPL asks for one request at a time.

log = logging.getLogger(__name__)
# Kept between checks, so NASA isn't asked again for things that hardly change.
_names: dict = {"at": None, "names": {}}
_places: dict[int, dict] = {}


def contacts(xml: bytes) -> dict:
    """Spacecraft with a live signal. A dish can point at one without any signal passing."""
    root = ET.fromstring(xml)
    found: dict[int, dict] = {}
    station = None
    for item in root:  # each station is followed by its dishes, at the same level
        if item.tag == "station":
            station = item.get("friendlyName")
        if item.tag != "dish":
            continue
        for signal in item:
            if signal.tag not in ("upSignal", "downSignal") or signal.get("active") != "true":
                continue
            code, number = (signal.get("spacecraft") or "").upper(), abs(int(signal.get("spacecraftID") or 0))
            if not code or not number or number == 99 or code in NOT_SPACECRAFT:
                continue
            c = found.setdefault(number, {"id": number, "code": code, "sending": False, "receiving": False,
                                          "rate": 0, "dishes": []})
            if signal.tag == "upSignal":
                c["sending"] = True
            else:
                c["receiving"] = True
                c["rate"] = max(c["rate"], float(signal.get("dataRate") or 0))
            dish = {"station": station, "dish": item.get("name")}
            if dish not in c["dishes"]:
                c["dishes"].append(dish)
    at = datetime.fromtimestamp(int(root.findtext("timestamp")) / 1000, UTC)
    return {"at": at.isoformat(), "contacts": list(found.values())}


def names(client: httpx.Client, now: datetime) -> dict[str, str]:
    if not _names["at"] or now - _names["at"] > timedelta(days=1):
        root = ET.fromstring(client.get(f"{SITE}/config.xml").raise_for_status().content)
        _names.update(at=now, names={s.get("name", "").upper(): s.get("friendlyName") for s in root.iter("spacecraft")})
    return _names["names"]


def place(client: httpx.Client, number: int, now: datetime) -> list[float] | None:
    """Where it is from Earth, in AU. None if JPL doesn't know."""
    what = "499" if number in ON_MARS else f"-{number}"
    return next(iter(horizons.positions(client, what, "399", now, now + timedelta(hours=1), "AU-D")), None)


def fetch(client: httpx.Client) -> dict:
    now = datetime.now(UTC)
    data = contacts(client.get(f"{SITE}/data/dsn.xml").raise_for_status().content)
    known = {}
    try:
        known = names(client, now)
    except (httpx.HTTPError, ET.ParseError) as e:  # codes will do until the next check
        log.warning("spacecraft names: %r", e)
    asked = 0
    for c in data["contacts"]:
        c["name"] = known.get(c["code"]) or c["code"]
        old = _places.get(c["id"])
        if asked < LOOKUPS and (not old or now >= old["again"]):
            asked += 1
            try:
                _places[c["id"]] = old = {"from_earth": place(client, c["id"], now), "again": now + timedelta(hours=1)}
            except (httpx.HTTPError, ValueError, IndexError) as e:
                # An old position is still close, and none at all only hides the distance.
                log.warning("position of %s: %r", c["code"], e)
                _places[c["id"]] = old = {"from_earth": old and old["from_earth"], "again": now + timedelta(minutes=10)}
        c["from_earth"] = old["from_earth"] if old else None
    return data


DSN_FEEDS = [Snapshot("dsn", "dsn", timedelta(minutes=1), fetch)]
