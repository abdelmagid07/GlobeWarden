CREATE EXTENSION IF NOT EXISTS postgis;

-- One row per check of a feed. A failed check gets a row too, so gaps are visible.
CREATE TABLE feed_runs (
    id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    feed         text NOT NULL,              -- e.g. usgs_day, usgs_month
    source       text NOT NULL,              -- e.g. usgs
    started_at   timestamptz NOT NULL DEFAULT now(),
    finished_at  timestamptz,
    -- A row left as 'running' means the poller died partway through.
    status       text NOT NULL DEFAULT 'running'
                 CHECK (status IN ('running', 'ok', 'incomplete', 'error')),
    reports_seen int NOT NULL DEFAULT 0,
    added        int NOT NULL DEFAULT 0,
    changed      int NOT NULL DEFAULT 0,
    withdrawn    int NOT NULL DEFAULT 0,
    note         text
);
CREATE INDEX feed_runs_recent ON feed_runs (feed, started_at DESC);

-- Every version of every report. The source of truth.
CREATE TABLE observations (
    id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    run_id            bigint NOT NULL REFERENCES feed_runs (id),
    source            text NOT NULL,
    source_id         text NOT NULL,
    listing           text NOT NULL CHECK (listing IN ('listed', 'withdrawn')),
    -- Three different clocks:
    observed_at       timestamptz NOT NULL,  -- when we learned it (replay uses this)
    source_updated_at timestamptz,           -- when the agency says it last edited it
    occurred_at       timestamptz NOT NULL,  -- when the event began in the real world
    last_activity_at  timestamptz NOT NULL,  -- latest moment the report describes
    closed_at         timestamptz,           -- when the agency declared it over
    hazard            text NOT NULL,
    kind              text NOT NULL,         -- the agency's own type, e.g. 'quarry blast'
    origin            text NOT NULL,         -- the agency that first produced the data
    title             text NOT NULL,
    review_status     text,
    alert_level       text,
    magnitude         double precision,
    magnitude_unit    text,
    depth_km          double precision,
    -- geography measures metres on a globe; geometry would measure degrees on a flat map.
    location          geography(Geometry, 4326) NOT NULL,
    content_hash      text NOT NULL,
    raw               jsonb NOT NULL
);
CREATE INDEX observations_history ON observations (source, source_id, observed_at);

-- Append-only, enforced by the database rather than by good intentions.
CREATE FUNCTION refuse_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'observations is append-only: % is not allowed', TG_OP;
END $$;
CREATE TRIGGER observations_append_only
    BEFORE UPDATE OR DELETE OR TRUNCATE ON observations
    FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();

-- Latest state of each event, for fast map queries.
CREATE TABLE events (
    source                text NOT NULL,
    source_id             text NOT NULL,     -- the first ID we saw; it never changes here
    aliases               text[] NOT NULL,   -- every ID the agency currently uses for it
    latest_observation_id bigint NOT NULL REFERENCES observations (id),
    listing               text NOT NULL,
    hazard                text NOT NULL,
    kind                  text NOT NULL,
    title                 text NOT NULL,
    alert_level           text,
    magnitude             double precision,
    magnitude_unit        text,
    depth_km              double precision,
    occurred_at           timestamptz NOT NULL,
    last_activity_at      timestamptz NOT NULL,
    closed_at             timestamptz,
    source_updated_at     timestamptz,
    location              geography(Geometry, 4326) NOT NULL,
    content_hash          text NOT NULL,
    first_seen_at         timestamptz NOT NULL,
    last_seen_at          timestamptz NOT NULL,
    missing_polls         int NOT NULL DEFAULT 0,
    PRIMARY KEY (source, source_id)
);
CREATE INDEX events_location ON events USING gist (location);
CREATE INDEX events_aliases ON events USING gin (aliases);
CREATE INDEX events_activity ON events (source, last_activity_at);
