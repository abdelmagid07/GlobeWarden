-- Heliowatch's own arrival forecasts, saved before the outcome is known.
-- Working one out afterwards wouldn't be a forecast, so rows can't be changed.
CREATE TABLE model_forecasts (
    id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    model        text NOT NULL,             -- a new design gets a new name
    simulation   text NOT NULL,             -- the NASA forecast it answers
    eruption     text NOT NULL,
    due          timestamptz NOT NULL,
    inputs       jsonb NOT NULL,            -- the measurement it used
    numbers      double precision[] NOT NULL,
    learned_from integer NOT NULL,          -- how many past trips
    saved_at     timestamptz NOT NULL DEFAULT now(),
    UNIQUE (model, simulation)
);
CREATE FUNCTION refuse_forecast_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'model_forecasts is append-only: % is not allowed', TG_OP;
END $$;
CREATE TRIGGER model_forecasts_append_only
    BEFORE UPDATE OR DELETE OR TRUNCATE ON model_forecasts
    FOR EACH STATEMENT EXECUTE FUNCTION refuse_forecast_change();
