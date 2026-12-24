-- Solar eruptions and asteroids don't happen at a place on Earth.
ALTER TABLE observations ALTER COLUMN location DROP NOT NULL;
ALTER TABLE events ALTER COLUMN location DROP NOT NULL;
CREATE INDEX events_hazard ON events (hazard, occurred_at);
