"""NOAA's map of where auroras are likely to be overhead within the next hour or so."""
import base64
from datetime import timedelta

import httpx

from hazard.feeds import Snapshot

WIDE, TALL = 360, 181


def pack(data: dict) -> dict:
    """The map arrives as 65,160 [longitude, latitude, chance] triples. One byte per
    point, north to south from 180° west, says the same in a tenth of the space."""
    grid = bytearray(WIDE * TALL)
    if len(data["coordinates"]) != len(grid):
        raise ValueError("NOAA's aurora map has a new shape")
    for lon, lat, chance in data["coordinates"]:
        grid[(90 - lat) * WIDE + (lon + 180) % WIDE] = max(0, min(100, chance))
    return {"for": data["Forecast Time"], "grid": base64.b64encode(grid).decode()}


def fetch(client: httpx.Client) -> dict:
    r = client.get("https://services.swpc.noaa.gov/json/ovation_aurora_latest.json")
    return pack(r.raise_for_status().json())


AURORA_FEEDS = [Snapshot("aurora", "noaa", timedelta(minutes=10), fetch)]
