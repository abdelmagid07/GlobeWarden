"""Where Saturn's best known moons will be, hour by hour, for the next few days."""
from datetime import UTC, datetime, timedelta

import httpx

from hazard import horizons
from hazard.feeds import Snapshot

MOONS = {"Enceladus": 602, "Tethys": 603, "Dione": 604, "Rhea": 605, "Titan": 606}
HOURS = 72  # far more than the time between checks, so one failed check doesn't matter


def fetch(client: httpx.Client) -> dict:
    # From a little earlier, because what we see of Saturn left it over an hour ago.
    start = datetime.now(UTC).replace(minute=0, second=0, microsecond=0) - timedelta(hours=2)
    moons = {}
    for name, number in MOONS.items():
        path = horizons.positions(client, str(number), "699", start, start + timedelta(hours=HOURS), "KM-S")
        if len(path) != HOURS + 1:
            raise ValueError(f"Horizons sent {len(path)} positions for {name}")
        moons[name] = [[round(v) for v in at] for at in path]
    return {"start": start.isoformat(), "moons": moons}


SATURN_FEEDS = [Snapshot("saturn_moons", "jpl", timedelta(hours=12), fetch)]
