# Natural hazard globe: design doc

2026-12-23 · Abdel Magid

## Overview

Natural hazard globe is a live 3D map of storms, floods, wildfires and earthquakes. It collects reports from several public feeds, replays how each event unfolded, shows what is near a chosen location, and estimates the chance of an earthquake there.

Hazard feeds show the latest picture and overwrite what came before. The system keeps every version of every report, so it can show how the picture changed.

## Goals

- Show each event once, credited to the agency that reported it.
- Reconstruct what was known about an event at any past moment since polling began.
- Show active hazards within a chosen distance of any location.
- Publish earthquake probabilities with a public record of their accuracy.
- Measure how much the first report of an event can be trusted, and publish the result.
- Stay useful when a source is slow, down or changed.

## User experience

- **See** current hazards on the globe.
- **Focus on a location** and see what is happening nearby. Browser location is requested only on a click, city search is the fallback, and locations are never stored.
- **Open an event** to see its details, which agency reported it and how the report has changed.
- **Replay** an event with a slider that shows what was known at each moment.
- **See it from space** with satellite imagery from before and during a wildfire or storm.
- **Check the odds** of an earthquake near that location, beside a public record of how accurate past estimates were.
- **Read the study** of how first reports change over time.

## Data sources

Each hazard comes from one feed, so no event appears twice.

| Source | Used for | Known limits |
| --- | --- | --- |
| [EONET](https://eonet.gsfc.nasa.gov/docs/v3) | Storms, wildfires, icebergs | [Newest earthquake is from September 2018](https://eonet.gsfc.nasa.gov/api/v3/events?category=earthquakes&status=all&limit=5); [locations and extents are approximate](https://eonet.gsfc.nasa.gov/what-is-eonet) |
| [USGS](https://earthquake.usgs.gov/earthquakes/feed/v1.0/geojson.php) | Live earthquakes, updated every minute; past earthquakes for the forecast | Earthquakes only |
| [GDACS](https://www.gdacs.org) | Floods | Searches appear to stop at 100 results, so the poller requests short date ranges |

The feeds overlap because they republish each other. In a December 2026 sample covering about 30 days, 587 of EONET's 608 wildfires and all 19 of its floods linked to GDACS, and 99 of 100 GDACS earthquakes credited USGS's earthquake center. Floods come straight from GDACS because EONET's start times were 5 hours earlier for 18 of those 19.

In an [October 2026 sample](https://eonet.gsfc.nasa.gov/api/v3/events?status=open&days=30&limit=200), only EONET's storms and icebergs had movement tracks. Each wildfire was a single point, so replay will be richest for storms.

## System design

Pollers save every version of every report, and the globe and forecast read from that history.

```mermaid
flowchart TD
    EONET["<b>EONET</b><br/>Storms, fires, ice"] --> Pollers
    USGS["<b>USGS</b><br/>Earthquakes, live and past"] --> Pollers
    GDACS["<b>GDACS</b><br/>Floods"] --> Pollers
    Pollers["<b>Pollers</b><br/>Check each feed on a timer"] --> Health["<b>Feed health</b><br/>Public status page"]
    Pollers --> Observations["<b>Observations</b><br/>Every version, never edited"]
    Observations --> Events["<b>Events</b><br/>Current state of each event"]
    Observations --> Forecast["<b>Earthquake forecast</b><br/>Odds by area, with scores"]
    Events --> Globe["<b>Globe</b><br/>Location focus, replay slider, earthquake odds"]
    Forecast --> Globe
```

The pollers and forecast run in Python, with FastAPI serving the data. Storage is Postgres with PostGIS, and the front end is Next.js with MapLibre.

### Data model

| Table | Holds | Key rule |
| --- | --- | --- |
| `feed_runs` | Each check of a source: time, result, delay, error | Failed checks are recorded too |
| `observations` | Each version of each report, with location, original agency and raw data | Rows are added, never edited; a new row only when the report changed or was withdrawn |
| `events` | One row per event, with its latest state | Keeps the first ID the feed gave it, plus any later ones, since USGS can change an earthquake's ID; what the map shows can be rebuilt from `observations` |
| `forecasts` | Area, time window, magnitude, probability, model | Saved before the outcome is known |

### Withdrawn reports

Feeds sometimes drop a report without saying so. When a report disappears, the poller adds a "no longer listed" observation so that replay shows it going away. It does this only if the report is missing from two complete checks, is recent enough that the feed should list it, and a direct lookup confirms it is gone. EONET's lookup can't confirm this, so its reports are never marked withdrawn.

### Replaying history

Every observation stores two times: when the event happened and when the app learned about it. Replay uses the second, so it can only go back to the day polling starts. That makes the pollers the first thing to deploy.

### Satellite views

Clicking a wildfire or storm shows satellite imagery from before and during it, synced to the replay slider.

EONET's API has a [layers endpoint](https://eonet.gsfc.nasa.gov/docs/v3) that lists imagery services for each hazard category. For wildfires, it lists [true-color layers from the MODIS and VIIRS instruments](https://eonet.gsfc.nasa.gov/api/v3/layers/wildfires), served by NASA's GIBS.

The imagery has not been tested yet. Clouds or low resolution could make some events look poor, so events without a clear image fall back to the map alone. This feature comes last.

### Forecasting earthquakes

The forecast gives a probability for an area and time window, never a predicted time and place. It starts with a baseline: how often earthquakes of that size have happened there. A second model then adds recent activity, because earthquakes cluster, and has to beat the baseline to be kept. Both are compared with ETAS, the standard statistical model of earthquake clustering.

Each forecast is saved with its model version before its time window opens, and never edited. Once the window closes and the earthquake reports have settled, it is scored and added to a public scorecard. The scorecard shows every forecast, including the misses, and says so if ETAS wins.

The page labels the forecast as an experiment, not a safety tool, and links to official alerts.

### Studying first reports

The study asks how far the first report of an event is from the settled one, and how long it takes to settle. It covers location, magnitude, reporting delay and withdrawals.

It starts with earthquakes, because USGS [keeps older versions](https://earthquake.usgs.gov/fdsnws/event/1/) of its reports, so past years can be studied without waiting for the pollers. The pollers' own history then extends it to storms, wildfires and floods.

Magnitude alone may not be interesting: in a check of 12 recent earthquakes, USGS's own magnitude never changed after its first report. A pilot on about 500 earthquakes decides which measures are worth a full study.

### Handling feed failures

Each source is polled separately, so one failure doesn't block the others. When a source is down, the globe keeps showing its last saved data marked with its age, and the feed health page shows the outage.

## Alternatives considered

| Decision | Alternative | Why not |
| --- | --- | --- |
| Poll straight into Postgres | A Kafka streaming pipeline | The data volume is small, and it adds services to run without a clear benefit |
| Keep every version of a report | Update one row per event | Replay would be impossible, and bad source data couldn't be traced |
| Use one feed per hazard | Match reports across feeds | The feeds mostly republish the same reports, so there is little to match; this can be revisited if an independent source is added |
| Give earthquake probabilities | Predict the next event | Nobody can reliably predict an earthquake's time and place |

## Build plan

Each phase ends with a working release, and later phases don't block earlier ones.

| Phase | Build | Done when |
| --- | --- | --- |
| 1. Collect and show | EONET, USGS and GDACS pollers, version history, basic globe | Pollers run for a week, and any failed check is recorded |
| 2. Location focus | Location button, city search, nearby list | A visitor can see everything within a chosen distance |
| 3. Replay | Timeline slider, saved replay as the opening view | One event replays start to finish |
| 4. Forecast | Baseline, second model, ETAS comparison, public scorecard | All three models are scored on earthquakes they were not built from, and live forecasts are being saved |
| 5. First-report study | Pilot, full analysis, published write-up | The findings are public and can be reproduced from the published code and data |
| 6. Satellite views | Before and during imagery, synced to the slider | One wildfire and one storm show imagery, and events without it fall back to the map |

### First steps

- [x] Check GDACS's feed format and how often it overlaps with EONET and USGS
- [x] Create the database tables
- [ ] Deploy the EONET, USGS and GDACS pollers
- [ ] Put the first events on a globe
- [ ] Run the first-report pilot on about 500 past earthquakes

## Success measures

- **History:** any event can be replayed from its first saved report, including changes and withdrawals.
- **Forecast:** events given a 10% chance happen about 10% of the time, and the second model has a better log score than the baseline on the same earthquakes. The ETAS comparison is published either way.
- **Study:** it reports a clear answer with its uncertainty, even if the answer is that first reports barely change.
- **Reliability:** a source outage never takes down the globe, and every outage appears on the feed health page.
- **First impression:** from phase 3, the globe opens on a saved replay, so it is clear and interesting even on a quiet day.

## Risks

| Risk | Response |
| --- | --- |
| A feed cuts off its results and events are missed | Request short date ranges, and record a check that hits the limit as incomplete |
| A feed goes down or changes format | Keep showing saved data, marked with its age |
| The forecast is mistaken for a warning | Show probabilities only, with the experiment label and official links |
| The project grows too large | Finish each phase before starting the next; satellite views are the first thing to cut |

## Open questions

- What area size and magnitude cutoff give the earthquake forecast enough past events to work from?
- How long do earthquake reports take to settle, so that forecasts are scored on final data?