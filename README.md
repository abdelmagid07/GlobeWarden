# Heliowatch

Live hazards on Earth and heading for it: earthquakes, storms, fires, solar eruptions and asteroids. It remembers every version of every report. See [DESIGN.md](DESIGN.md) for the full plan.

**Status:** everything described here works. [deploy/](deploy/) has the Terraform to put it on AWS and remove it again.

## Run it

You need Docker, and Node.js 22 for the website.

```sh
cp .env.example .env          # then set a password and a free NASA key in .env
docker compose up -d --build
docker compose logs -f poller

cd web
npm install
npm run dev                   # then open http://localhost:3000
```

Open a database prompt with `docker compose exec db psql -U hazard`.

`docker compose down` stops everything and keeps the data. Adding `-v` **deletes the collected history**, which can't be downloaded again.

## Test it

The tests need the database running, and Python 3.13. They use their own temporary databases.

```sh
python -m venv .venv
.venv/Scripts/python -m pip install -r requirements-dev.txt   # .venv/bin/python on Mac or Linux
.venv/Scripts/python -m pytest
```

The storm replay runs in the browser, so its logic has its own tests, which need Node 22.18 or later: `cd web && npm test`.

## How it works

| File | Job |
| --- | --- |
| [hazard/feeds.py](hazard/feeds.py) | Fetches each feed and converts it to one common shape |
| [hazard/space.py](hazard/space.py) | The same for solar, asteroid and fireball feeds |
| [hazard/aurora.py](hazard/aurora.py), [hazard/dsn.py](hazard/dsn.py), [hazard/mars.py](hazard/mars.py), [hazard/saturn.py](hazard/saturn.py) | Feeds where only the latest copy matters |
| [hazard/scorecard.py](hazard/scorecard.py), [hazard/model.py](hazard/model.py) | Scoring rules, and our own arrival forecast; no database or network code |
| [hazard/store.py](hazard/store.py) | Decides what is new, changed or withdrawn |
| [hazard/poller.py](hazard/poller.py) | Runs one thread per feed and records every check |
| [hazard/api.py](hazard/api.py) | Read-only API for the website; try it at http://localhost:8000/docs |
| [migrations/](migrations/) | Database tables |
| [web/](web/) | The globe: Next.js and MapLibre, with [NASA GIBS](https://earthdata.nasa.gov/gibs) satellite imagery and [OpenFreeMap](https://openfreemap.org) labels |

| Feed | Checked every | Covers |
| --- | --- | --- |
| `usgs_day` | 1 minute | Earthquakes from the past day |
| `usgs_month` | 1 hour | Late corrections to the past month's earthquakes |
| `eonet` | 15 minutes | Storms, wildfires, icebergs |
| `gdacs` | 15 minutes | Floods |
| `noaa_flares` | 5 minutes | Solar flares |
| `noaa_kp` | 15 minutes | Geomagnetic activity: 3 days of predictions, then what happened |
| `donki_cme`, `donki_shock` | 2 hours | Solar eruptions, NASA's arrival predictions, and shocks that arrived |
| `jpl_approaches` | 3 hours | Asteroids passing within 7.5 million km |
| `jpl_sentry` | 6 hours | Asteroids with a possible future impact |
| `jpl_fireballs` | 6 hours | Meteors that exploded in the atmosphere |

## Imagery

`web/public/earth` holds NASA's Blue Marble (day) and Black Marble (night) for the zoomed-out globe, so the first view never waits on NASA. Closer detail comes from NASA GIBS. Live mode blends the two photos by the sun's current position; the photos themselves are not live.

`web/public/features` holds the four pictures on the home panel, taken from the site itself.

`web/public/sky` holds the space behind it: NASA's [Milky Way map](https://svs.gsfc.nasa.gov/4851) and [Moon map](https://svs.gsfc.nasa.gov/4720), 5,044 stars from [d3-celestial](https://github.com/ofrohn/d3-celestial) (BSD license), and maps of the Sun, planets and Saturn's rings from [Solar System Scope](https://www.solarsystemscope.com/textures/) (CC BY 4.0). Directions and the Moon's phase are real for the current moment. The Sun, Moon and planets are drawn much larger than life.

Zooming out from Earth offers the solar system, drawn with Three.js. It never switches by itself. Planets are in their real directions from the Sun, but distances are squeezed so that Mercury and Neptune fit in one view. Eruptions head the way NASA measured. Their position is an estimate timed to NASA's predicted arrival, because nothing tracks them for most of the trip.

## Scorecard

`/scorecard` checks NASA's forecasts of solar eruptions reaching Earth against what happened, back to January 2023. The rules are in `hazard/scorecard.py`, which has no database or network code, and the page explains them too. The `donki_archive` feed downloads the past forecasts on first start and again each week, because NASA sometimes links an arrival to its eruption much later. It needs your own `NASA_API_KEY`: the shared demo key allows too few requests.

### Our own model

`hazard/model.py` forecasts arrivals too: a formula with four fitted numbers that uses an eruption's speed, direction and width. Its design was chosen on forecasts from 2023 and 2024, then tested on the 90 arrivals since January 2025. The test was rerun once, to stop it using links NASA only made after the arrival, and the model was not adjusted to the results.

| Forecast time from | Typically off by | Within 12 hours |
| --- | --- | --- |
| NASA | 6.6 hours | 73% |
| Our model | 10.8 hours | 57% |
| Average travel time | 15.5 hours | 39% |

NASA's simulation wins. The model does clearly beat the average: it is 3.4 to 7.6 hours closer on average (95% range). Each new forecast is saved in `model_forecasts` before the outcome is known, and the database refuses to change it. That test has now been used, so a new design needs a new name and can only be judged on forecasts saved after it was frozen.

## Mars

Every two hours the poller asks NASA for both rovers' photos, position and route (`hazard/mars.py`). Only the latest good copy is kept, in the `snapshots` table, so an outage at NASA never empties the page. Browsers load the photos straight from NASA. The globe uses the Solar System Scope map with its colors toned down, and every planet is turned to its real tilt and time of day.

## Who's talking

Every minute the poller reads NASA's [Deep Space Network feed](https://eyes.nasa.gov/dsn/dsn.html) for the spacecraft its antennas are in contact with (`hazard/dsn.py`). Only live signals count: a dish can point at a spacecraft without anything passing. Distances come from [JPL Horizons](https://ssd.jpl.nasa.gov/horizons/), once an hour for each spacecraft, because the network's own distance fields have been empty. If the feed is more than 10 minutes old, the page says so instead of calling it live.

## The Moon, Jupiter and Saturn

The Moon shows its real phase, distance and tilt, with famous landing sites in place. Jupiter's four big moons are calculated in the browser with [astronomy-engine](https://github.com/cosinekitty/astronomy). Saturn's come from JPL Horizons (`hazard/saturn.py`). Their directions are real, but their distances are squeezed and their sizes enlarged. The maps are from [Solar System Scope](https://www.solarsystemscope.com/textures/) (CC BY 4.0) and aren't live, so clouds and storms are not where they are today.

## Aurora tonight

The green glow on the globe is NOAA's live aurora map, refreshed every 10 minutes (`hazard/aurora.py`). The verdict for a city is worked out in the browser (`web/lib/aurora.ts`):

1. Auroras follow magnetic latitude, so `scripts/build_cities.py` works it out ahead of time for 28,570 places by following Earth's magnetic field lines.
2. [NOAA's rule of thumb](https://www.swpc.noaa.gov/content/tips-viewing-aurora) says how close to the equator auroras reach: 66° magnetic latitude when the field is calm, and 2° farther for each step of the Kp index. Up to 2° beyond that counts as low in the sky, and up to 3° as a slim chance. In storms the slim chance stretches to the latitudes on [NOAA's storm scale](https://www.swpc.noaa.gov/noaa-scales-explanation), which reach 40° at Kp 9.
3. Only the hours when the Sun is at least 10° below the horizon count. Clouds are not included.

The words, such as "slim chance", are our reading of that rule, not NOAA's forecast for the city. Searching happens in a list that ships with the site, so the city is never sent to the server or saved. Like any map, the globe does load NASA images of the area it shows.

Places come from [GeoNames](https://www.geonames.org) (CC BY 4.0), and the magnetic field model is [IGRF-14](https://www.ncei.noaa.gov/products/international-geomagnetic-reference-field).

## The storm of May 2024

The replay follows the strongest solar storm in 20 years from the Sun to Earth, in about 80 seconds. It is history, so its data ships as one file, `web/public/replay/may-2024.json`, built by `scripts/build_replay.py`. Everything on screen is worked out from the position on the timeline (`web/lib/replay.ts`), so it plays, jumps and runs backwards the same way.

What is real and what is estimated:

- **Forecasts** come from [NASA DONKI](https://ccmc.gsfc.nasa.gov/tools/DONKI/). Each appears when its simulation finished, and the one shown is the earliest direct hit NASA then expected, or a glancing one if there was no other. The last, for 12:50 UTC on May 10, was 3 hours 46 minutes early. The scorecard gives the same result, and the script stops if the two ever disagree. NASA may have edited its archive since 2024. The nine eruptions shown are the ones it later linked to the storm.
- **Clouds** head the way NASA measured, but nothing tracked them on the way. Each is timed to the arrival NASA later linked it to, not to the forecasts, so the picture shows what happened and the words show what was expected.
- **Activity** is the measured Kp index from [GFZ Potsdam](https://kp.gfz.de) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)). It covers 3 hours at a time, so the block in which the storm hit is held back until the shock at 16:36 UTC.
- **The auroras** are an estimate. How far they reach follows the same rule as the city check above, but the ribbon shapes are made up. People [reported seeing this storm](https://gc.copernicus.org/articles/7/297/2024/) from as low as 30° magnetic latitude, farther than the rule allows, and the city check says so.

## Quirks in the data

- **NOAA's Kp feed skips a day.** After midnight UTC it can jump from yesterday's measurements to tomorrow's forecast. The poller fills the hole from NOAA's written 3-day forecast.
- **EONET start times are 5 hours early** for the events it takes from GDACS: 91 of 91 wildfires compared, and 18 of 19 floods. Times are saved exactly as sent, and the API corrects them for display.
- **EONET withdrawals can't be detected.** It answers a lookup for a missing event with a server error, so the poller never claims an EONET report was withdrawn.
- **USGS earthquakes can change ID.** `events.source_id` is the first ID we saw, and `aliases` holds all the current ones.
- **USGS includes quarry blasts and explosions.** They are saved as `other_seismic`.
