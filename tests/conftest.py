import os
import uuid
from pathlib import Path

import psycopg
import pytest

from hazard.db import connect, migrate


def _base_url() -> str:
    if url := os.environ.get("TEST_DATABASE_URL"):
        return url
    env = dict(line.split("=", 1) for line in
               (Path(__file__).parent.parent / ".env").read_text().split())
    return f"postgresql://hazard:{env['POSTGRES_PASSWORD']}@127.0.0.1:5432"


@pytest.fixture(scope="session")
def template():
    """One migrated database per test run. Installing PostGIS is slow; copying is not."""
    name = f"test_template_{uuid.uuid4().hex}"
    with psycopg.connect(f"{_base_url()}/hazard", autocommit=True) as admin:
        admin.execute(f'CREATE DATABASE "{name}"')
        try:
            with connect(f"{_base_url()}/{name}") as c:
                migrate(c)
            yield name
        finally:
            admin.execute(f'DROP DATABASE "{name}" WITH (FORCE)')


@pytest.fixture
def conn(template):
    """A throwaway copy per test, so no test can see another's data."""
    name = f"test_{uuid.uuid4().hex}"
    with psycopg.connect(f"{_base_url()}/hazard", autocommit=True) as admin:
        admin.execute(f'CREATE DATABASE "{name}" TEMPLATE "{template}"')
        try:
            with connect(f"{_base_url()}/{name}") as c:
                yield c
        finally:
            admin.execute(f'DROP DATABASE "{name}" WITH (FORCE)')
