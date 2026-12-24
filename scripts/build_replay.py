"""Builds web/public/replay/may-2024.json: everything the replay of the May 2024 storm shows.

The storm is history, so this ran once and its result ships with the site. To run it again
(needs numpy, and igrf14coeffs.txt as described in build_cities.py):
    python -m scripts.build_replay <path to igrf14coeffs.txt>

Eruptions, simulations and arrivals: NASA DONKI (https://kauai.ccmc.gsfc.nasa.gov/DONKI/)
Magnetic activity: the definitive Kp index, GFZ Potsdam, CC BY 4.0 (https://kp.gfz.de)
"""
import json
import os
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path

from hazard.scorecard import _time, match, standing_forecast

OUT = Path(__file__).parent.parent / "web/public/replay/may-2024.json"
DONKI = "https://api.nasa.gov/DONKI"
KP = "https://kp.gfz.de/app/json/"
FIRST = datetime(2024, 5, 7, tzinfo=UTC)      # the first eruptions NASA blamed for the storm
START = datetime(2024, 5, 8, tzinfo=UTC)
END = datetime(2024, 5, 12, 12, tzinfo=UTC)
GRID = 5  # degrees between points of the magnetic latitude map


def iso(t: datetime) -> str:
    return t.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def expected(cmes: list[dict], now: datetime) -> dict | None:
    """When NASA expected the storm to begin, going only by simulations finished before now.

    That is the earliest direct hit it was forecasting, or the earliest glancing one if there
    was no other. Once that time has passed it stays, as a forecast that is overdue.
    """
    standing = [f for c in cmes if (f := standing_forecast(c, now))]
    return min(standing, key=lambda f: (f["glancing"], f["due"], f["made"]), default=None)


def forecasts(cmes: list[dict], shock: datetime) -> list[dict]:
    """Every change in that forecast until the storm arrived."""
    finished = sorted({_time(r["modelCompletionTime"]) for c in cmes for a in c["cmeAnalyses"] or []
                       for r in a.get("enlilList") or [] if r.get("modelCompletionTime")})
    changes = []
    for made in finished:
        # A simulation counts from just after it finished.
        f = expected(cmes, made + timedelta(seconds=1)) if made < shock else None
        if f and (not changes or (f["due"], f["glancing"]) != (changes[-1]["due"], changes[-1]["glancing"])):
            changes.append({"made": made, "due": f["due"], "glancing": f["glancing"], "url": f["url"]})
    return changes


def build(cmes: list[dict], shocks: list[dict], kp: dict) -> dict:
    at_earth = {s["activityID"]: _time(s["eventTime"]) for s in shocks if s["location"] == "Earth"}
    first = min(t for t in at_earth.values() if t > START)
    clouds, used = [], []
    for c in sorted(cmes, key=lambda c: c["startTime"]):
        hits = [at_earth[e["activityID"]] for e in c.get("linkedEvents") or [] if e["activityID"] in at_earth]
        if not hits or not FIRST <= _time(c["startTime"]) < first:
            continue
        a = next(a for a in c["cmeAnalyses"] if a["isMostAccurate"])
        used.append(c)
        # Timed to the arrival that was measured, not to a forecast, which kept changing.
        clouds.append({"id": c["activityID"], "left_sun": iso(_time(c["startTime"])), "tenth_au_at": iso(_time(a["time21_5"])),
                       "longitude": a["longitude"], "latitude": a["latitude"], "half_angle": a["halfAngle"], "speed": a["speed"],
                       "arrives": iso(min(hits)), "url": c.get("link"), "ours": None,
                       "glancing": all(r.get("isEarthGB") for r in a.get("enlilList") or [])})
    changes = forecasts(used, first)
    arrived = next(f for f in match(cmes, shocks, END)["arrived"] if f["arrived"] == first)
    # The scorecard judges the same arrival, so the two must agree.
    assert arrived["due"] == changes[-1]["due"], (arrived["due"], changes[-1])
    return {"start": iso(START), "hit": iso(first), "end": iso(END),
            "eruptions": clouds,
            "forecasts": [f | {"made": iso(f["made"]), "due": iso(f["due"])} for f in changes],
            "shocks": sorted(iso(t) for t in at_earth.values() if first <= t <= END),
            "kp": [{"time": t, "kp": v} for t, v in zip(kp["datetime"], kp["Kp"], strict=True)]}


def magnetic_map(coefficients_file: Path) -> dict:
    import numpy as np

    from scripts.build_cities import coefficients, magnetic_latitude
    lat, lon = np.meshgrid(np.arange(90, -91, -GRID), np.arange(-180, 180, GRID), indexing="ij")
    # Exactly on a pole there is no east or west to measure.
    flat = np.clip(lat.ravel().astype(float), -89.9, 89.9)
    found = magnetic_latitude(flat, lon.ravel().astype(float), *coefficients(coefficients_file.read_text()))
    return {"step": GRID, "values": [round(float(v), 1) for v in found]}


def main() -> None:
    import httpx

    with httpx.Client(headers={"User-Agent": "heliowatch/0.1"}, timeout=20) as client:
        key = {"X-Api-Key": os.environ.get("NASA_API_KEY") or "DEMO_KEY"}
        def get(url: str, headers: dict | None = None, **params: str) -> list | dict:
            return client.get(url, params=params, headers=headers).raise_for_status().json()
        days = {"startDate": "2024-05-06", "endDate": "2024-05-14"}
        cmes, shocks = get(f"{DONKI}/CME", key, **days), get(f"{DONKI}/IPS", key, **days)
        kp = get(KP, start="2024-05-08T00:00:00Z", end="2024-05-12T21:00:00Z", index="Kp")
    data = build(cmes, shocks, kp) | {"magnetic": magnetic_map(Path(sys.argv[1])), "retrieved": iso(datetime.now(UTC))[:10]}
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(json.dumps(data, separators=(",", ":")) + "\n", encoding="utf-8", newline="\n")
    print({k: v for k, v in data.items() if k not in ("magnetic", "kp")}, OUT.stat().st_size // 1000, "KB")


if __name__ == "__main__":
    main()
