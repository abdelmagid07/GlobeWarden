-- The latest copy of things that aren't events, such as what a Mars rover is seeing.
-- A failed check changes nothing here, so visitors keep the last good copy.
CREATE TABLE snapshots (
    name       text PRIMARY KEY,
    data       jsonb NOT NULL,
    checked_at timestamptz NOT NULL
);
