"""Heliowatch's own forecast of when a solar eruption reaches Earth.

A formula with four fitted numbers: a starting value, and one each for the eruption's speed, how
far from Earth it is aimed, and its width. It learns from past eruptions how long each took to
arrive from a tenth of the way out, where NASA measures them.

- It uses the measurement NASA's own simulation started from, never NASA's arrival time, so the
  two forecasts are independent.
- For each forecast it learns only from trips that had already ended when NASA made its own.
- It says when an eruption would arrive, not whether it will.
- One simulation can follow several eruptions. The model picks from what was known then: of those
  wide enough to reach Earth, the one it expects first.
- The design was chosen on forecasts from 2023 and 2024. Those from 2025 on are the fair test.

That test has now been looked at, so it can't judge another design fairly. A changed model needs a
new NAME, and can only be judged on forecasts saved after it was frozen.
"""
import math
import random
from datetime import UTC, datetime, timedelta

NAME = "log-speed-1"
ENOUGH = 20                                  # past trips needed before it will say anything
TEST_FROM = datetime(2025, 1, 1, tzinfo=UTC)
SHRINK = 0.01                                # holds the numbers back when there is little data
HOUR = timedelta(hours=1)


def usable(m: dict | None) -> bool:
    return bool(m) and all(m.get(k) is not None for k in ("speed", "longitude", "latitude", "half_angle", "at"))


def _from_earth(m: dict) -> float:
    """How far from Earth it is aimed, in degrees."""
    longitude, latitude = math.radians(m["longitude"]), math.radians(m["latitude"])
    return math.degrees(math.acos(math.cos(latitude) * math.cos(longitude)))


def _inputs(m: dict) -> list[float]:
    return [1.0, math.log(max(m["speed"], 50) / 500), _from_earth(m) / 45, m["half_angle"] / 45]


def _solve(a: list[list[float]], b: list[float]) -> list[float]:
    """Gaussian elimination. Four unknowns don't justify a math library."""
    n = len(b)
    rows = [[*row, value] for row, value in zip(a, b)]
    for i in range(n):
        pivot = max(range(i, n), key=lambda r: abs(rows[r][i]))
        rows[i], rows[pivot] = rows[pivot], rows[i]
        for r in range(i + 1, n):
            k = rows[r][i] / rows[i][i]
            rows[r] = [x - k * y for x, y in zip(rows[r], rows[i])]
    out = [0.0] * n
    for i in reversed(range(n)):
        out[i] = (rows[i][n] - sum(rows[i][j] * out[j] for j in range(i + 1, n))) / rows[i][i]
    return out


def fit(trips: list[dict]) -> list[float]:
    """Least absolute error, so a few strange trips can't drag the answer far. It is found by
    repeating a weighted least squares fit, each time trusting the worst misses less."""
    xs = [_inputs(t["measured"]) for t in trips]
    ys = [(t["arrived"] - t["measured"]["at"]) / HOUR for t in trips]
    size = range(len(xs[0]))
    weights, answer = [1.0] * len(xs), [0.0] * len(size)
    for _ in range(100):
        a = [[sum(w * x[i] * x[j] for w, x in zip(weights, xs)) + (SHRINK if i == j and i else 0) for j in size] for i in size]
        b = [sum(w * x[i] * y for w, x, y in zip(weights, xs, ys)) for i in size]
        before, answer = answer, _solve(a, b)
        weights = [1 / max(abs(y - sum(p * q for p, q in zip(x, answer))), 2.0) for x, y in zip(xs, ys)]
        if max(abs(p - q) for p, q in zip(before, answer)) < 1e-4:
            break
    return answer


def forecast(f: dict, numbers: list[float]) -> tuple[datetime, dict] | None:
    """When it should arrive, and the measurement that says so."""
    known = [m for m in f["followed"] if usable(m)]
    if not known:
        return None
    reach = [m for m in known if _from_earth(m) <= m["half_angle"]]
    # If none quite reaches Earth, the one that comes closest will have to do.
    choice = reach or [min(known, key=lambda m: _from_earth(m) - m["half_angle"])]
    return min(((m["at"] + HOUR * sum(p * q for p, q in zip(_inputs(m), numbers)), m) for m in choice), key=lambda c: c[0])


def add_ours(arrived: list[dict]) -> None:
    """What the model would have said about each past arrival, knowing only what came before."""
    fitted: dict[int, list[float]] = {}
    for f in arrived:
        trips = [p for p in arrived if usable(p["measured"]) and p["arrived"] < f["made"]]
        f["ours_error_h"] = None
        if len(trips) >= ENOUGH:
            # Trips are only ever added as time passes, so the count says which ones they are.
            if len(trips) not in fitted:
                fitted[len(trips)] = fit(trips)
            if said := forecast(f, fitted[len(trips)]):
                f["ours_error_h"] = (said[0] - f["arrived"]) / HOUR


def difference(theirs: list[float], ours: list[float], draws: int = 2000) -> dict | None:
    """How many hours closer ours are on average than theirs, with a 95% range. Found by
    redrawing the same arrivals many times. If the range includes 0, there is no clear winner."""
    gaps = [abs(t) - abs(o) for t, o in zip(theirs, ours)]
    if len(gaps) < ENOUGH:
        return None
    pick = random.Random(1)
    means = sorted(sum(pick.choices(gaps, k=len(gaps))) / len(gaps) for _ in range(draws))
    return {"closer_h": sum(gaps) / len(gaps), "from_h": means[int(draws * 0.025)], "to_h": means[int(draws * 0.975)]}
