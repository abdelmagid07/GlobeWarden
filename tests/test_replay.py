import json
from datetime import UTC, datetime

from scripts.build_replay import OUT, expected, forecasts


def at(text):
    return datetime.fromisoformat(text).replace(tzinfo=UTC)


def eruption(start, *runs):
    """Runs are (finished, arrives, glancing)."""
    return {"activityID": start, "startTime": start + "Z", "cmeAnalyses": [{"enlilList": [
        {"modelCompletionTime": made + "Z", "estimatedShockArrivalTime": due and due + "Z", "isEarthGB": g, "link": made}
        for made, due, g in runs]}]}


SLOW = eruption("2024-05-07T03:00", ("2024-05-07T13:00", "2024-05-10T14:00", True))
FAST = eruption("2024-05-08T05:00", ("2024-05-08T16:00", "2024-05-11T01:00", False),
                ("2024-05-09T20:00", "2024-05-10T12:00", False),
                ("2024-05-10T15:00", "2024-05-10T18:00", False))


def test_only_finished_simulations_are_known():
    assert expected([SLOW, FAST], at("2024-05-07T12:59")) is None
    assert expected([SLOW, FAST], at("2024-05-08T15:59"))["due"] == at("2024-05-10T14:00")


def test_a_direct_hit_matters_more_than_an_earlier_glancing_one():
    assert expected([SLOW, FAST], at("2024-05-08T17:00"))["due"] == at("2024-05-11T01:00")


def test_changes_stop_at_the_arrival_and_an_overdue_forecast_stays():
    changes = forecasts([SLOW, FAST], at("2024-05-10T16:36"))
    assert [c["due"] for c in changes] == [at("2024-05-10T14:00"), at("2024-05-11T01:00"), at("2024-05-10T12:00")]


def test_the_file_that_ships():
    data = json.loads(OUT.read_text(encoding="utf-8"))
    assert data["hit"] == "2024-05-10T16:36:00Z"
    assert data["forecasts"][-1]["due"] == "2024-05-10T12:50:00Z"
    assert all(f["made"] < data["hit"] for f in data["forecasts"])
    assert len(data["eruptions"]) == 9 and all(e["left_sun"] < data["hit"] <= e["arrives"] for e in data["eruptions"])
    assert max(s["kp"] for s in data["kp"]) == 9
    assert data["kp"][-1]["time"] == "2024-05-12T21:00:00Z" and len(data["kp"]) == 40
    # The glow and the city check must agree on how far each place is from the magnetic poles.
    step, values = data["magnetic"]["step"], data["magnetic"]["values"]
    assert len(values) == (180 // step + 1) * (360 // step)
    cities = (OUT.parent.parent / "cities.txt").read_text(encoding="utf-8").splitlines()[1:400]
    for name, _, lat, lon, magnetic, _ in (c.split("|") for c in cities):
        x, y = (float(lon) + 180) / step, (90 - float(lat)) / step
        i, j, wide = int(x), int(y), 360 // step
        near = [values[(j + b) * wide + (i + a) % wide] for a in (0, 1) for b in (0, 1)]
        if abs(float(magnetic)) > 25:  # nearer the equator it doesn't matter, and it changes sign
            assert min(near) - 1 <= float(magnetic) <= max(near) + 1, name
