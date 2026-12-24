"""Database connection and migrations."""
import os
from pathlib import Path

import psycopg
from psycopg.rows import dict_row

MIGRATIONS = Path(__file__).parent.parent / "migrations"


def connect(url: str | None = None) -> psycopg.Connection:
    # autocommit means each statement stands alone unless we open conn.transaction().
    return psycopg.connect(
        url or os.environ["DATABASE_URL"], autocommit=True, row_factory=dict_row
    )


def migrate(conn: psycopg.Connection) -> None:
    """Run each SQL file once, in order."""
    conn.execute(
        "CREATE TABLE IF NOT EXISTS schema_migrations "
        "(name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())"
    )
    done = {r["name"] for r in conn.execute("SELECT name FROM schema_migrations")}
    for path in sorted(MIGRATIONS.glob("*.sql")):
        if path.name not in done:
            with conn.transaction():
                conn.execute(path.read_text(encoding="utf-8"))
                conn.execute("INSERT INTO schema_migrations (name) VALUES (%s)", [path.name])
