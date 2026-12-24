"""What NASA's two working Mars rovers are seeing, and where they are."""
from collections.abc import Callable
from dataclasses import dataclass
from datetime import timedelta

import httpx

SITE = "https://mars.nasa.gov"
PHOTOS = 7  # one large, then three rows of two
ROUTE_POINTS = 300


@dataclass
class Snapshot:
    """A feed where only the latest state matters, so no history is kept."""
    name: str
    source: str
    every: timedelta
    fetch: Callable[[httpx.Client], dict]


def _json(client: httpx.Client, path: str, params: dict | None = None) -> dict:
    return client.get(f"{SITE}/{path}", params=params).raise_for_status().json()


def different_views(photos: list[dict], count: int = PHOTOS) -> list[dict]:
    """Rovers photograph the same spot again and again. Take the newest photo, then the newest
    of each other direction, choosing views of the landscape before views of the ground."""
    picked: list[dict] = []
    photos = sorted(photos, key=lambda p: p["taken"], reverse=True)
    for p in photos[:1] + [p for p in photos if -25 < p["up"] < 12] + photos:
        def same(q):
            across = abs(p["across"] - q["across"]) % 360
            return min(across, 360 - across) < 15 and abs(p["up"] - q["up"]) < 8
        if len(picked) < count and not any(same(q) for q in picked):
            picked.append(p)
    return [{k: v for k, v in p.items() if k not in ("across", "up")}
            for p in sorted(picked, key=lambda p: p["taken"], reverse=True)]


def perseverance_photos(client: httpx.Client) -> list[dict]:
    found = _json(client, "rss/api/", {
        "feed": "raw_images", "category": "mars2020", "feedtype": "json", "num": 100, "page": 0,
        "order": "sol desc", "search": "MCZ_LEFT"})["images"]
    return [{
        "small": i["image_files"]["small"], "large": i["image_files"]["large"],
        "taken": i["date_taken_utc"].split(".")[0] + "Z", "sol": i["sol"], "camera": "Mastcam-Z",
        "across": float(i["extended"]["mastAz"]), "up": float(i["extended"]["mastEl"])}
        for i in found
        # The other filters are for geology, and look black and white or nearly dark.
        if i["sample_type"] == "Full" and i["camera"]["filter_name"] == "ZCAM_L0_RGB"
        and _number(i["extended"]["mastAz"]) and _number(i["extended"]["mastEl"])]


def curiosity_photos(client: httpx.Client, sol: int) -> list[dict]:
    # Thumbnails arrive days before full photos, so ask for the full ones first.
    found = _json(client, "api/v1/raw_image_items/", {
        "order": "sample_type_sort asc,date_taken desc", "per_page": 200, "page": 0,
        "condition_1": "msl:mission", "condition_2": "NAV_LEFT_B,NAV_RIGHT_B:instrument:in",
        "condition_3": f"{sol - 14}:sol:gte"})["items"]
    return [{
        "small": i["url"].replace(".JPG", "-br.JPG"), "large": i["url"], "taken": i["date_taken"].split(".")[0] + "Z",
        "sol": i["sol"], "camera": "Navigation camera",
        "across": float(i["extended"]["mast_az"]), "up": float(i["extended"]["mast_el"])}
        for i in found
        if i["extended"]["sample_type"] == "full" and i["subframe_rect"] == "(1,1,1024,1024)"
        and _number(i["extended"]["mast_az"]) and _number(i["extended"]["mast_el"])]


def _number(value: str | None) -> bool:
    try:
        return float(value) is not None
    except (TypeError, ValueError):  # NASA writes "UNK" when it doesn't know
        return False


def _where(client: httpx.Client, code: str) -> dict:
    folder = f"mmgis-maps/{code}/Layers/json/{code}_waypoints"
    now = _json(client, f"{folder}_current.json")["features"][-1]["properties"]
    stops = [f["geometry"]["coordinates"][:2] for f in _json(client, f"{folder}.json")["features"]]
    step = max(1, len(stops) // ROUTE_POINTS)
    return {"lon": now["lon"], "lat": now["lat"], "sol": now["sol"], "driven_km": now["dist_total_m"] / 1000,
            "route": [[round(x, 5), round(y, 5)] for x, y in stops[::step] + [[now["lon"], now["lat"]]]]}


def perseverance(client: httpx.Client) -> dict:
    return {**_where(client, "M20"), "photos": _some(perseverance_photos(client))}


def curiosity(client: httpx.Client) -> dict:
    where = _where(client, "MSL")
    return {**where, "photos": _some(curiosity_photos(client, where["sol"]))}


def _some(photos: list[dict]) -> list[dict]:
    if not photos:  # better an error, and yesterday's photos, than an empty page
        raise ValueError("NASA sent no usable photos")
    return different_views(photos)


MARS_FEEDS = [
    Snapshot("perseverance", "mars", timedelta(hours=2), perseverance),
    Snapshot("curiosity", "mars", timedelta(hours=2), curiosity),
]
