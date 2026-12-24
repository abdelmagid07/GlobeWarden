import httpx
import pytest
from fastapi.testclient import TestClient
from psycopg.types.json import Jsonb

from hazard import dsn
from hazard.api import create_app

FEED = b"""<dsn>
<station name="gdscc" friendlyName="Goldstone"/>
<dish name="DSS14"><downSignal active="true" dataRate="0" spacecraft="DSN" spacecraftID="-99"/></dish>
<dish name="DSS24"><upSignal active="false" spacecraft="IMAP" spacecraftID="-43"/>
  <downSignal active="false" dataRate="508700" spacecraft="IMAP" spacecraftID="-43"/></dish>
<dish name="DSS25"><downSignal active="true" dataRate="160" spacecraft="VGR1" spacecraftID="-31"/></dish>
<station name="cdscc" friendlyName="Canberra"/>
<dish name="DSS43"><upSignal active="true" dataRate="0" spacecraft="VGR1" spacecraftID="-31"/>
  <downSignal active="true" dataRate="40" spacecraft="VGR1" spacecraftID="-31"/>
  <downSignal active="true" dataRate="6875" spacecraft="M20" spacecraftID="-168"/></dish>
<timestamp>1798136383000</timestamp></dsn>"""
CONFIG = b'<config><spacecraftMap><spacecraft name="vgr1" friendlyName="Voyager 1"/></spacecraftMap></config>'


@pytest.fixture(autouse=True)
def fresh():
    dsn._names.update(at=None, names={})
    dsn._places.clear()


def test_only_spacecraft_with_a_live_signal_count():
    found = {c["code"]: c for c in dsn.contacts(FEED)["contacts"]}
    assert set(found) == {"VGR1", "M20"}  # not a test, and not a dish that is only pointing
    assert found["VGR1"]["sending"] and found["VGR1"]["receiving"] and found["VGR1"]["rate"] == 160
    assert found["VGR1"]["dishes"] == [{"station": "Goldstone", "dish": "DSS25"}, {"station": "Canberra", "dish": "DSS43"}]
    assert not found["M20"]["sending"]


def run(horizons):
    asked = []

    def answer(request):
        if "horizons" in request.url.path:
            asked.append(request.url.params["COMMAND"])
            return horizons
        return httpx.Response(200, content=CONFIG if request.url.path.endswith("config.xml") else FEED)
    with httpx.Client(transport=httpx.MockTransport(answer)) as client:
        return [dsn.fetch(client), dsn.fetch(client)], asked


def test_distances_are_asked_for_once_and_rovers_use_mars():
    row = "2461399.25, A.D. 2026-Dec-24 18:00:00.0000, -3.2E+01, -1.3E+02, 9.9E+01,"
    (first, second), asked = run(httpx.Response(200, json={"result": f"x\n$$SOE\n{row}\n$$EOE"}))
    assert sorted(asked) == ["'-31'", "'499'"]
    assert second["contacts"][0]["from_earth"] == [-32.0, -130.0, 99.0]
    assert [c["name"] for c in first["contacts"]] == ["Voyager 1", "M20"]


def test_contacts_survive_when_horizons_fails():
    (first, _), asked = run(httpx.Response(503))
    assert len(first["contacts"]) == 2 and first["contacts"][0]["from_earth"] is None
    assert len(asked) == 2  # and it isn't asked again straight away


def test_api_works_before_the_first_check(conn):
    i = conn.info
    with TestClient(create_app(f"postgresql://{i.user}:{i.password}@{i.host}:{i.port}/{i.dbname}")) as api:
        assert api.get("/api/signals").json() == {"at": None, "contacts": []}
        conn.execute("INSERT INTO snapshots VALUES ('dsn', %s, now())", [Jsonb(dsn.contacts(FEED))])
        assert api.get("/api/signals").json()["at"] == "2026-12-24T18:19:43+00:00"
