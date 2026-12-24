"""JPL Horizons: where things in the solar system are. JPL asks for one request at a time."""
from datetime import datetime
from threading import Lock

import httpx

URL = "https://ssd.jpl.nasa.gov/api/horizons.api"
_turn = Lock()  # two feeds ask, each on its own thread


def positions(client: httpx.Client, what: str, seen_from: str, start: datetime, stop: datetime,
              units: str) -> list[list[float]]:
    """x, y and z for each hour, on axes set by Earth's orbit. Empty if JPL doesn't know."""
    params = {
        "format": "json", "COMMAND": f"'{what}'", "OBJ_DATA": "NO", "EPHEM_TYPE": "VECTORS", "CENTER": f"'500@{seen_from}'",
        "START_TIME": f"'{start:%Y-%m-%d %H:%M}'", "STOP_TIME": f"'{stop:%Y-%m-%d %H:%M}'", "STEP_SIZE": "'1h'",
        "VEC_TABLE": "1", "OUT_UNITS": units, "REF_PLANE": "ECLIPTIC", "CSV_FORMAT": "YES"}
    with _turn:
        r = client.get(URL, params=params)
    result = r.raise_for_status().json().get("result", "")
    if "$$SOE" not in result:
        return []
    rows = result.split("$$SOE")[1].split("$$EOE")[0].strip().splitlines()
    return [[float(v) for v in row.split(",")[2:5]] for row in rows]
