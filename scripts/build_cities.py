"""Builds web/public/cities.txt: the places people can check for auroras.

Run it by hand if the list ever needs refreshing (needs numpy):
    python scripts/build_cities.py <folder with the downloads below>
- cities1000.zip, admin1CodesASCII.txt and countryInfo.txt from
  https://download.geonames.org/export/dump/ (CC BY 4.0)
- igrf14coeffs.txt from https://www.ngdc.noaa.gov/IAGA/vmod/coeffs/

Auroras follow magnetic latitude, not the ordinary kind. It is worked out by following the
magnetic field line from each place to its highest point, in the IGRF model of Earth's field.
"""
import io
import sys
import zipfile
from pathlib import Path

import numpy as np

YEAR = 2027.0
FARTHEST = 40.0  # Earth radii. Lines that go beyond this start near a magnetic pole.


def coefficients(text: str) -> tuple[np.ndarray, np.ndarray]:
    g, h = np.zeros((14, 14)), np.zeros((14, 14))
    for line in text.splitlines():
        part = line.split()
        if part and part[0] in "gh":
            n, m, latest, yearly = int(part[1]), int(part[2]), float(part[-2]), float(part[-1])
            (g if part[0] == "g" else h)[n, m] = latest + yearly * (YEAR - 2025)
    return g, h


def field(p: np.ndarray, g: np.ndarray, h: np.ndarray) -> np.ndarray:
    """The field's direction and strength at points given as x, y, z in Earth radii."""
    r = np.linalg.norm(p, axis=1)
    cos, sin = p[:, 2] / r, np.maximum(np.hypot(p[:, 0], p[:, 1]) / r, 1e-9)
    lon = np.arctan2(p[:, 1], p[:, 0])
    # Schmidt semi-normalised Legendre functions, and their slopes, built up one from another.
    P, D = {(0, 0): np.ones_like(r)}, {(0, 0): np.zeros_like(r)}
    zero = np.zeros_like(r)
    up, south, east = zero.copy(), zero.copy(), zero.copy()
    for n in range(1, 14):
        for m in range(n + 1):
            if n == m:
                k = np.sqrt(1 - 1 / (2 * n)) if n > 1 else 1.0
                P[n, m] = k * sin * P[n - 1, m - 1]
                D[n, m] = k * (sin * D[n - 1, m - 1] + cos * P[n - 1, m - 1])
            else:
                a, b = (2 * n - 1) / np.sqrt(n * n - m * m), np.sqrt(((n - 1) ** 2 - m * m) / (n * n - m * m))
                P[n, m] = a * cos * P[n - 1, m] - b * P.get((n - 2, m), zero)
                D[n, m] = a * (cos * D[n - 1, m] - sin * P[n - 1, m]) - b * D.get((n - 2, m), zero)
            wave = g[n, m] * np.cos(m * lon) + h[n, m] * np.sin(m * lon)
            turn = m * (h[n, m] * np.cos(m * lon) - g[n, m] * np.sin(m * lon))
            fall = r ** -(n + 2.0)
            up += (n + 1) * fall * wave * P[n, m]
            south -= fall * wave * D[n, m]
            east -= fall * turn * P[n, m] / sin
    cl, sl = np.cos(lon), np.sin(lon)
    return np.stack([(up * sin + south * cos) * cl - east * sl,
                     (up * sin + south * cos) * sl + east * cl, up * cos - south * sin], axis=1)


def magnetic_latitude(lat: np.ndarray, lon: np.ndarray, g: np.ndarray, h: np.ndarray) -> np.ndarray:
    a, o = np.radians(lat), np.radians(lon)
    p = np.stack([np.cos(a) * np.cos(o), np.cos(a) * np.sin(o), np.sin(a)], axis=1)
    b = field(p, g, h)
    way = np.sign((b * p).sum(1))[:, None]  # +1 where the field points out of the ground
    top, going = np.ones(len(p)), np.ones(len(p), bool)

    def ahead(q, w):
        f = field(q, g, h) * w
        return f / np.linalg.norm(f, axis=1)[:, None]
    while going.any():
        q, w = p[going], way[going]
        step = 0.02 * np.linalg.norm(q, axis=1)[:, None] ** 1.2
        k1 = ahead(q, w)
        k2 = ahead(q + step / 2 * k1, w)
        k3 = ahead(q + step / 2 * k2, w)
        q = q + step / 6 * (k1 + 2 * k2 + 2 * k3 + ahead(q + step * k3, w))
        r = np.linalg.norm(q, axis=1)
        rising = (r > top[going]) & (r < FARTHEST)
        p[going] = q
        top[going] = np.maximum(top[going], r)
        going[np.flatnonzero(going)[~rising]] = False
    # The field points out of the ground in the southern half.
    return -way[:, 0] * np.degrees(np.arccos(np.sqrt(1 / top)))


def main(folder: Path) -> None:
    g, h = coefficients((folder / "igrf14coeffs.txt").read_text())
    known = {"Tromso": (69.65, 18.96), "Fairbanks": (64.84, -147.72), "Reykjavik": (64.15, -21.94),
             "Boston": (42.36, -71.06), "Columbus": (39.96, -83.0), "Edinburgh": (55.95, -3.19),
             "Yellowknife": (62.45, -114.37), "Hobart": (-42.88, 147.33), "Longyearbyen": (78.22, 15.65)}
    at = np.array(list(known.values()))
    print({k: round(float(v), 1) for k, v in zip(known, magnetic_latitude(at[:, 0], at[:, 1], g, h))})

    rows = [line.split("\t") for line in io.TextIOWrapper(
        zipfile.ZipFile(folder / "cities1000.zip").open("cities1000.txt"), encoding="utf-8")]
    regions = dict(line.split("\t")[:2] for line in (folder / "admin1CodesASCII.txt").read_text("utf-8").splitlines())
    countries = {p[0]: p[4] for line in (folder / "countryInfo.txt").read_text("utf-8").splitlines()
                 if not line.startswith("#") and (p := line.split("\t"))}
    lat, lon = (np.array([float(r[i]) for r in rows]) for i in (4, 5))
    people = np.array([int(r[14]) for r in rows])
    # Suburbs and districts are listed as well; PPLX marks a part of another place.
    whole = np.array([r[7] not in ("PPLX", "PPLH", "PPLQ", "PPLW") for r in rows])
    maybe = np.flatnonzero(whole & ((people >= 5000) | (np.abs(lat) >= 55)))
    mag = np.abs(m := magnetic_latitude(lat[maybe], lon[maybe], g, h))
    # Small towns only where auroras are at all likely.
    keep = (people[maybe] >= 100_000) | ((mag >= 40) & (people[maybe] >= 5000)) | (mag >= 58)
    chosen = sorted(zip(maybe[keep], m[keep]), key=lambda x: -people[x[0]])
    zones = sorted({rows[i][17] for i, _ in chosen})
    number = {z: n for n, z in enumerate(zones)}
    lines = [" ".join(zones)]
    for i, magnetic in chosen:
        r = rows[i]
        region = regions.get(f"{r[8]}.{r[10]}", "") if r[8] in ("US", "CA", "AU") else ""
        place = ", ".join(filter(None, [region, countries.get(r[8], "") if r[8] != "US" else "US"]))
        lines.append(f"{r[1]}|{place}|{lat[i]:.2f}|{lon[i]:.2f}|{magnetic:.1f}|{number[r[17]]}")
    out = Path(__file__).parent.parent / "web/public/cities.txt"
    out.write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")
    print(len(lines) - 1, "places,", out.stat().st_size // 1000, "KB")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
