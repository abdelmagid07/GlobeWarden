"""Scores NASA's forecasts of when solar eruptions reach Earth.

The rules, which the scorecard page also explains:
- NASA is judged on the forecast that stood when the outcome came: its last simulation
  finished before the arrival. Simulations run afterwards don't count.
- One simulation can follow several eruptions. It is one forecast, not several.
- NASA decides which eruption caused which shock. Those links are used as they are.
- Only shocks at Earth count, not ones that reached other spacecraft.
- Heliowatch's own model (see model.py) is scored on the same arrivals.
"""
from collections import defaultdict
from collections.abc import Iterable
from datetime import UTC, datetime, timedelta
from statistics import mean, median, quantiles

from hazard import model

SETTLED = timedelta(days=3)  # after a due time, how long NASA gets to record an arrival
ENOUGH = 20                  # past arrivals needed before "the average" means anything


def _time(value: str) -> datetime:
    at = datetime.fromisoformat(value)
    return at if at.tzinfo else at.replace(tzinfo=UTC)


def _measured(cme: dict, analysis: dict) -> dict:
    """The measurement a simulation started from, not any later revision."""
    return {"eruption": cme.get("activityID"), "left_sun": _time(cme["startTime"]),
            "speed": analysis.get("speed"), "longitude": analysis.get("longitude"),
            "latitude": analysis.get("latitude"), "half_angle": analysis.get("halfAngle"),
            "at": _time(analysis["time21_5"]) if analysis.get("time21_5") else None}


def standing_forecast(cme: dict, before: datetime | None = None) -> dict | None:
    """What NASA last said before a moment: a forecast, or None if it expected no hit."""
    runs = [(a, r) for a in cme.get("cmeAnalyses") or [] for r in a.get("enlilList") or []
            if r.get("modelCompletionTime")]
    standing = None
    for a, r in sorted(runs, key=lambda run: _time(run[1]["modelCompletionTime"])):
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
            "url": r.get("link") or cme.get("link"), "measured": _measured(cme, a)}
    return standing


def match(cmes: Iterable[dict], shocks: Iterable[dict], now: datetime) -> dict[str, list[dict]]:
    """Pairs every forecast with its outcome."""
    # In a fixed order, or ties would make the scores depend on how the database returned the rows.
    cmes = sorted(cmes, key=lambda c: (_time(c["startTime"]), c.get("activityID") or ""))
    # Everything each simulation followed. Which of them NASA later linked to an arrival is
    # hindsight, so anything forecasting alongside NASA must choose from the whole list.
    followed = defaultdict(list)
    for c in cmes:
        for a in c.get("cmeAnalyses") or []:
            for name in {r["link"] for r in a.get("enlilList") or [] if r.get("link")}:
                followed[name].append(_measured(c, a))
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
    for f in arrived + by_due:
        f["followed"] = followed.get(f["id"]) or [f["measured"]]
    return {"arrived": arrived, "surprises": surprises,
            "unrecorded": [f for f in by_due if f["due"] <= now - SETTLED],
            "waiting": [f for f in by_due if f["due"] > now - SETTLED]}


def add_simple_guess(arrived: list[dict]) -> None:
    """What you'd get by assuming every trip takes the average time, using only earlier trips."""
    for f in arrived:
        trips = [(p["arrived"] - p["left_sun"]) for p in arrived if p["arrived"] < f["made"]]
        f["guess_error_h"] = None
        if len(trips) >= ENOUGH:
            guess = min(m["left_sun"] for m in f["followed"]) + sum(trips, timedelta()) / len(trips)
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


def compare(fair: list[dict]) -> dict:
    """NASA, the average trip and our model, on the same arrivals."""
    nasa, guess, ours = ([f[k] for f in fair] for k in ("error_h", "guess_error_h", "ours_error_h"))
    return {"nasa": timing(nasa), "guess": timing(guess), "ours": timing(ours),
            "closer_than_nasa": model.difference(nasa, ours), "closer_than_guess": model.difference(guess, ours)}


def score(cmes: Iterable[dict], shocks: Iterable[dict], now: datetime, saved: dict[str, dict] | None = None) -> dict:
    """"saved" holds the forecasts our model really made in advance, by simulation."""
    saved = saved or {}
    found = match(cmes, shocks, now)
    arrived, unrecorded = found["arrived"], found["unrecorded"]
    add_simple_guess(arrived)
    model.add_ours(arrived)
    fair = [f for f in arrived if f["guess_error_h"] is not None]  # both judged on the same arrivals
    three = [f for f in fair if f["ours_error_h"] is not None]
    live = [f | {"ours_error_h": (saved[f["id"]]["due"] - f["arrived"]) / timedelta(hours=1)} for f in arrived
            if f["id"] in saved and saved[f["id"]]["saved_at"] < f["arrived"]]
    for f in found["waiting"]:
        f["ours_due"] = saved[f["id"]]["due"] if f["id"] in saved else None
    for f in arrived + unrecorded + found["waiting"]:
        del f["measured"], f["followed"]  # only the model needs these

    def kind(glancing: bool) -> dict:
        came = [f["error_h"] for f in arrived if f["glancing"] == glancing]
        return {"arrived": len(came), "timing": timing(came),
                "unrecorded": sum(f["glancing"] == glancing for f in unrecorded)}
    years = sorted({f["arrived"].year for f in arrived})
    return {**found, "direct": kind(False), "glancing": kind(True),
            "timing": timing([f["error_h"] for f in arrived]),
            "versus": {"nasa": timing([f["error_h"] for f in fair]),
                       "guess": timing([f["guess_error_h"] for f in fair])},
            # The model was designed on the earlier forecasts, so only the later ones test it.
            "design": compare([f for f in three if f["made"] < model.TEST_FROM]),
            "test": compare([f for f in three if f["made"] >= model.TEST_FROM]),
            "live": [{"arrived": f["arrived"], "nasa_h": f["error_h"], "ours_h": f["ours_error_h"]} for f in live],
            "years": [{"year": y, **(timing([f["error_h"] for f in arrived if f["arrived"].year == y]) or {})}
                      for y in years]}
