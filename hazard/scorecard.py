"""Scores NASA's forecasts of when solar eruptions reach Earth.

The rules, which the scorecard page also explains:
- NASA is judged on the forecast that stood when the outcome came: its last simulation
  finished before the arrival. Simulations run afterwards don't count.
- One simulation can follow several eruptions. It is one forecast, not several.
- NASA decides which eruption caused which shock. Those links are used as they are.
- Only shocks at Earth count, not ones that reached other spacecraft.
"""
from collections import defaultdict
from collections.abc import Iterable
from datetime import UTC, datetime, timedelta
from statistics import mean, median, quantiles

SETTLED = timedelta(days=3)  # after a due time, how long NASA gets to record an arrival
ENOUGH = 20                  # past arrivals needed before "the average" means anything


def _time(value: str) -> datetime:
    at = datetime.fromisoformat(value)
    return at if at.tzinfo else at.replace(tzinfo=UTC)


def standing_forecast(cme: dict, before: datetime | None = None) -> dict | None:
    """What NASA last said before a moment: a forecast, or None if it expected no hit."""
    runs = [r for a in cme.get("cmeAnalyses") or [] for r in a.get("enlilList") or []
            if r.get("modelCompletionTime")]
    standing = None
    for r in sorted(runs, key=lambda r: _time(r["modelCompletionTime"])):
        made = _time(r["modelCompletionTime"])
        # Once a forecast has come due, a later simulation can't replace it.
        if (before and made >= before) or (standing and made >= standing["due"]):
            break
        due = _time(r["estimatedShockArrivalTime"]) if r.get("estimatedShockArrivalTime") else None
        if due and made >= due:
            continue  # it only ever described the past
        standing = due and {
            "id": r.get("link") or f"{made}", "due": due, "made": made,
            "glancing": bool(r.get("isEarthGB")), "left_sun": _time(cme["startTime"]),
            "url": r.get("link") or cme.get("link")}
    return standing


def match(cmes: Iterable[dict], shocks: Iterable[dict], now: datetime) -> dict[str, list[dict]]:
    """Pairs every forecast with its outcome."""
    at_earth = {s["activityID"]: _time(s["eventTime"]) for s in shocks if s["location"] == "Earth"}
    causes = defaultdict(list)
    unmatched = []
    for c in cmes:
        hits = [e["activityID"] for e in c.get("linkedEvents") or [] if e["activityID"] in at_earth]
        for h in hits:
            causes[h].append(c)
        if not hits:
            unmatched.append(c)

    arrived, surprises, used = [], [], set()
    for shock in sorted(causes, key=at_earth.get):
        at = at_earth[shock]
        standing = [f for c in causes[shock] if (f := standing_forecast(c, at))]
        fresh = [f for f in standing if f["id"] not in used]
        if fresh:
            # Two eruptions can arrive as one shock: NASA's latest word on either counts.
            f = max(fresh, key=lambda f: f["made"])
            arrived.append(f | {"arrived": at, "error_h": (f["due"] - at) / timedelta(hours=1)})
        elif not standing:
            surprises.append({"arrived": at, "left_sun": min(_time(c["startTime"]) for c in causes[shock])})
        # Otherwise it is a second shock from a forecast already scored on its first.
        used |= {f["id"] for f in standing}

    # Forecasts with no recorded arrival, unless their simulation is matched above.
    alone = {f["id"]: f for c in unmatched if (f := standing_forecast(c)) and f["id"] not in used}
    by_due = sorted(alone.values(), key=lambda f: f["due"])
    return {"arrived": arrived, "surprises": surprises,
            "unrecorded": [f for f in by_due if f["due"] <= now - SETTLED],
            "waiting": [f for f in by_due if f["due"] > now - SETTLED]}


def add_simple_guess(arrived: list[dict]) -> None:
    """What you'd get by assuming every trip takes the average time, using only earlier trips."""
    for f in arrived:
        trips = [(p["arrived"] - p["left_sun"]) for p in arrived if p["arrived"] < f["made"]]
        f["guess_error_h"] = None
        if len(trips) >= ENOUGH:
            guess = f["left_sun"] + sum(trips, timedelta()) / len(trips)
            f["guess_error_h"] = (guess - f["arrived"]) / timedelta(hours=1)


def timing(errors: list[float]) -> dict | None:
    if len(errors) < 2:
        return None
    off = [abs(e) for e in errors]
    tenths = quantiles(errors, n=10, method="inclusive")
    return {"count": len(errors), "typical_h": median(off), "mean_h": mean(off), "lean_h": mean(errors),
            "within_6h": sum(o <= 6 for o in off) / len(off), "within_12h": sum(o <= 12 for o in off) / len(off),
            # Eight in ten arrivals fell between these, in hours after the forecast time.
            "from_h": -tenths[8], "to_h": -tenths[0]}


def score(cmes: Iterable[dict], shocks: Iterable[dict], now: datetime) -> dict:
    found = match(cmes, shocks, now)
    arrived, unrecorded = found["arrived"], found["unrecorded"]
    add_simple_guess(arrived)
    fair = [f for f in arrived if f["guess_error_h"] is not None]  # both judged on the same arrivals

    def kind(glancing: bool) -> dict:
        came = [f["error_h"] for f in arrived if f["glancing"] == glancing]
        return {"arrived": len(came), "timing": timing(came),
                "unrecorded": sum(f["glancing"] == glancing for f in unrecorded)}
    years = sorted({f["arrived"].year for f in arrived})
    return {**found, "direct": kind(False), "glancing": kind(True),
            "timing": timing([f["error_h"] for f in arrived]),
            "versus": {"nasa": timing([f["error_h"] for f in fair]),
                       "guess": timing([f["guess_error_h"] for f in fair])},
            "years": [{"year": y, **(timing([f["error_h"] for f in arrived if f["arrived"].year == y]) or {})}
                      for y in years]}
