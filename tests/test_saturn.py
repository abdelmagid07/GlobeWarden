import httpx
import pytest

from hazard import saturn


def test_every_moon_gets_every_hour_or_nothing_is_saved():
    def answer(rows):
        body = "x\n$$SOE\n" + "\n".join("2461399.25, A.D. 2026-Dec-24 18:00, 1.4E+01, -2.0E+00, 3.6E+00," for _ in range(rows)) + "\n$$EOE\n"
        return httpx.Client(transport=httpx.MockTransport(lambda _: httpx.Response(200, json={"result": body})))
    with answer(73) as client:
        data = saturn.fetch(client)
    assert set(data["moons"]) == {"Enceladus", "Tethys", "Dione", "Rhea", "Titan"}
    assert data["moons"]["Titan"][72] == [14, -2, 4]
    with answer(10) as client, pytest.raises(ValueError):
        saturn.fetch(client)
