# Heliowatch: design doc

2026-12-23 · Abdel Magid

## Overview

Heliowatch is a live view of hazards on Earth and heading for it: earthquakes, storms, wildfires and floods, plus solar eruptions, asteroids and fireballs. It opens on Earth as seen from space, with the solar system one step away.

Agencies overwrite their reports as they learn more. Heliowatch keeps every version, so it can show how the picture changed. It also checks predictions against what happened: NASA predicts when a solar eruption will reach Earth, and Heliowatch scores each prediction in public.

The rule for what belongs: it can affect people or spacecraft. Everything else is scenery.

## Goals

- Show what is happening on Earth, and what is on its way, in one view that needs no expertise.
- Say what each event means for people, not only its measurements.
- Reconstruct what was known at any past moment since polling began.
- Score NASA's and NOAA's predictions against what happened, and publish the results.
- Stay useful when a source is slow, down or changed.

## User experience

- **See Earth now**, with live day and night and current hazards.
- **See what is coming**: eruptions on their way, solar storm forecasts and asteroid passes, with countdowns.
- **Go to the solar system** (offered when you zoom out, never forced) and watch an eruption cross space toward Earth.
- **Visit a world**, starting with Mars and the latest rover photos.
- **Check for auroras** tonight from any city, without the city leaving the browser.
- **Open an event** to see its source and how the report changed.
- **Replay** the great storm of May 2024, seeing only the forecasts that existed at each moment.
- **Check the scorecard** to see how accurate the predictions have been.

Panels show pictures and figures first. There are no caveat labels beside them: notes fold behind an "i", and what is predicted, estimated or not to scale is listed on the About page with the sources.

The logo's O is an eclipse: the Sun breaking over Earth's edge. The page opens on the same eclipse, drawn exactly where the globe will be, and dawn then uncovers the live globe. Starting the globe can freeze a first-time visitor's page for about a second, so it starts only once the name is written and little is moving. The opening plays once per page load, a click or key skips it, and it never plays for people who ask their device for less motion.

## Data sources

Each hazard comes from one feed, so no event appears twice. Counts are from December 2026.

| Source | Used for | Known limits |
| --- | --- | --- |
| [USGS](https://earthquake.usgs.gov/earthquakes/feed/v1.0/geojson.php) | Earthquakes | An earthquake's ID can change |
| [EONET](https://eonet.gsfc.nasa.gov/docs/v3) | Storms, wildfires, icebergs | Times for events taken from GDACS are 5 hours early; withdrawals can't be confirmed |
| [GDACS](https://www.gdacs.org) | Floods | Searches appear to stop at 100 results |
| [NASA DONKI](https://api.nasa.gov) | Solar eruptions, arrival predictions, shocks that arrived | Needs a free key; at most 60 days per request |
| [NOAA SWPC](https://services.swpc.noaa.gov) | Solar flares; geomagnetic activity, predicted and observed; live aurora map | The flare feed covers 7 days; the geomagnetic feed can skip the current day, filled from the written forecast |
| [NASA's Deep Space Network](https://eyes.nasa.gov/dsn/dsn.html), [JPL Horizons](https://ssd.jpl.nasa.gov/horizons/) | Spacecraft in contact, and where they are | The network's distance fields are empty; Horizons has no recent path for some spacecraft |
| [NASA JPL](https://ssd-api.jpl.nasa.gov) | Asteroid passes, possible impacts, fireballs | Most asteroid sizes are estimates |

These also returned live data in a first test, and are for later phases: [JPL Horizons](https://ssd.jpl.nasa.gov/horizons/) for asteroid positions, and raw photos from the Perseverance and Curiosity rovers.

## System design

Pollers save every version of every report. The views and the scorecard read from that history.

```mermaid
flowchart TD
    Earth["<b>Earth feeds</b><br/>USGS, EONET, GDACS"] --> Pollers
    Space["<b>Space feeds</b><br/>DONKI, NOAA, JPL"] --> Pollers
    Pollers["<b>Pollers</b><br/>Check each feed on a timer"] --> Observations["<b>Observations</b><br/>Every version, never edited"]
    Observations --> Events["<b>Events</b><br/>Current state of each event"]
    Observations --> Scores["<b>Scorecard</b><br/>Predictions against outcomes"]
    Events --> API["<b>API</b><br/>Read-only"]
    Scores --> API
    API --> Views["<b>Views</b><br/>Earth, solar system, Mars"]
```

The pollers and API run in Python with FastAPI. Storage is Postgres with PostGIS. The front end is Next.js, with MapLibre for Earth, WebGL for the sky and Three.js for the solar system.

The website runs on Vercel, and the rest on one small AWS server behind CloudFront, described in Terraform. Containers on a managed service, with a managed database, would survive losing a server but cost several times more. That isn't worth it for one person's project that may be up for only days at a time. See [deploy/README.md](deploy/README.md).

### Data model

| Table | Holds | Key rule |
| --- | --- | --- |
| `feed_runs` | Each check of a feed: time, result, error | Failed checks are recorded too |
| `observations` | Each version of each report, with raw data | Rows are added, never edited; the database refuses changes |
| `events` | One row per event, with its latest state | What the views show can be rebuilt from `observations` |
| `model_forecasts` | Our own arrival forecasts, with their inputs | Saved before the outcome, never edited |
| `snapshots` | The latest copy of things that aren't events | A failed check keeps the last good copy |

Events in space have no location on Earth, so location is optional.

### Withdrawn reports

A report is marked withdrawn only if it is missing from two complete checks, is recent enough that the feed should list it, and a direct lookup confirms it is gone. Feeds that can't confirm this never produce withdrawals. JPL does confirm when it rules out an asteroid's possible impacts, so that good news is recorded.

### Scoring predictions

| Prediction | Made by | Outcome |
| --- | --- | --- |
| When an eruption reaches Earth | NASA | The shock measured by spacecraft near Earth |
| Geomagnetic activity for each 3-hour slot, up to 3 days ahead | NOAA | The observed value for that slot |

- Each prediction is scored using the last version made before the outcome, and also by how far ahead it was made.
- Misses count: an eruption that was predicted to arrive and never did, and a shock nobody predicted.
- Results are compared with a simple baseline, such as assuming every eruption takes the average travel time.

NASA's archive holds older predictions, so the scorecard doesn't have to start from zero. The archive may have been edited since, so scores from it are shown separately from scores of predictions Heliowatch saved itself. NASA also runs a [CME scoreboard](https://kauai.ccmc.gsfc.nasa.gov/CMEscoreboard/) for researchers. Heliowatch aims at everyone else.

### Replaying history

Every observation stores when the event happened and when the app learned about it. Replay uses the second, so it can only go back to the day polling started.

The storm of May 2024 is older than that, so its replay is built once from archives instead: NASA records when each simulation finished, which shows what was known when. It ships with the site as a small file and needs no server.

### Handling feed failures

Each feed is polled separately, so one failure doesn't block the others. A failing feed is retried after 1 minute, then 2, 4 and so on, up to its normal interval. The site keeps showing saved data and says which source is late.

## Alternatives considered

| Decision | Alternative | Why not |
| --- | --- | --- |
| Score NASA's and NOAA's predictions | Build an earthquake forecast | Solar predictions have clear outcomes within days, and few people have seen them scored |
| Track only what affects people or spacecraft | Track every space event | Without a rule, the project has no end |
| Poll straight into Postgres | A Kafka streaming pipeline | The data volume is small, and it adds services to run without a clear benefit |
| Keep every version of a report | Update one row per event | Replay and scoring would be impossible |
| Use one feed per hazard | Match reports across feeds | The Earth feeds mostly republish the same reports |

## Build plan

Each phase ends with a working release.

| Phase | Build | Done when |
| --- | --- | --- |
| 1. Collect and show Earth | All pollers, version history, satellite globe, list of what is coming | Pollers run for a week with every failed check recorded |
| 2. Go online | Cloud host, public address, backups | Anyone can open it, and polling no longer depends on a laptop |
| 3. Solar system view | Step out from Earth; planets and eruptions in their real directions | A visitor can follow an eruption from the Sun to Earth |
| 4. Scorecard | Scores for both kinds of prediction, with baselines | Past and live predictions are scored on a public page |
| 5. Mars | Mars globe, latest rover photos, eruptions predicted to reach Mars | A visitor can go from Earth to today's Mars photos |
| 6. Replay | Timeline slider | One solar storm replays from eruption to arrival |

Monitoring with Prometheus and Grafana follows once the public parts work.

### Next steps

- [x] Poll the Earth feeds
- [x] Poll the solar, asteroid and fireball feeds
- [x] Show Earth from space, with what is on its way
- [x] Get a NASA key, and test scoring on past predictions. (That quick test counted shocks at another spacecraft as arrivals at Earth, so its figures are replaced by the scorecard.)
- [x] Score NASA's arrival forecasts since 2023 on a public page, next to a simple guess
- [ ] Score NOAA's geomagnetic forecasts, once enough of our own history has built up
- [x] Choose a host, and script putting it online and taking it down
- [ ] Deploy to AWS and Vercel
- [x] Go from Earth to the solar system, with eruptions on their way
- [x] Mars: both rovers in place on a globe, with their latest photos, routes and local time, and eruptions heading there
- [x] Aurora tonight: NOAA's live map on the globe, and the chances for a city over the next nights
- [x] Who's talking: spacecraft in contact with NASA's antennas, drawn where they are, with how long their signals take
- [x] Our own arrival model, scored on the same page as NASA
- [x] Visit the Moon with its landing sites, and Jupiter and Saturn with their moons where they are now
- [x] Replay the storm of May 2024, from the first eruption to the auroras
- [x] Declutter the interface and add an About page, ready to go online
- [x] A logo, and an opening that uses it
- [ ] Replay any event from our own saved history
- [ ] Place close asteroids in the solar system, using positions from JPL Horizons

## Later ideas

- **Hazards near you**, worked out in the browser so locations are never sent or stored.
- **Alerts** for big events, such as a strong solar storm arriving.
- **First-report study:** how much the first report of an event can be trusted.

## Success measures

- **Clarity:** someone with no background can say what is on its way to Earth within 10 seconds.
- **Scorecard:** every prediction is scored, including misses, and compared with a baseline.
- **History:** any event can be replayed from its first saved version.
- **Reliability:** one source going down never takes down the site, and visitors can see which source is late.

## Risks

| Risk | Response |
| --- | --- |
| The project grows too large | Finish each phase first; apply the rule for what belongs |
| Eruptions can't be matched reliably to arrivals | Test on past data before building the scorecard; fall back to scoring NOAA's predictions, which need no matching |
| People mistake it for an official warning service | Link to the official source for every event, and say so on the site |
| Quiet weeks with little to see | Offer replays of past storms |
| A feed changes format | Record the check as incomplete and keep showing saved data |

## Open questions

- How often does NASA link an eruption to the shock it caused? Scoring depends on it.
- How should sizes and distances be shown, when true scale would make everything invisible?
- Do the rover photo feeds allow regular automated use?
