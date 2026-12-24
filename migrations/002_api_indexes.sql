-- Finds "the version before this one" quickly. observations_history sorts by time, not id.
CREATE INDEX observations_versions ON observations (source, source_id, id);
