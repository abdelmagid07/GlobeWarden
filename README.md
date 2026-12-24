# Heliowatch

Live hazards on Earth and heading for it: earthquakes, storms, fires, solar eruptions and asteroids. It remembers every version of every report. See [DESIGN.md](DESIGN.md) for the full plan.

**Status:** the pollers, history database, API and globe work. Location search and replay come next.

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

## How it works

| File | Job |
| --- | --- |
| [hazard/feeds.py](hazard/feeds.py) | Fetches each feed and converts it to one common shape |
| [hazard/space.py](hazard/space.py) | The same for solar, asteroid and fireball feeds |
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

`web/public/sky` holds the space behind it: NASA's [Milky Way map](https://svs.gsfc.nasa.gov/4851) and [Moon map](https://svs.gsfc.nasa.gov/4720), 5,044 stars from [d3-celestial](https://github.com/ofrohn/d3-celestial) (BSD license), and maps of the Sun, planets and Saturn's rings from [Solar System Scope](https://www.solarsystemscope.com/textures/) (CC BY 4.0). Directions and the Moon's phase are real for the current moment. The Sun, Moon and planets are drawn much larger than life.

Zooming out from Earth opens the solar system, drawn with Three.js. Planets are in their real directions from the Sun, but distances are squeezed so that Mercury and Neptune fit in one view. Eruptions head the way NASA measured. Their position is an estimate timed to NASA's predicted arrival, because nothing tracks them for most of the trip.

## Scorecard

`/scorecard` checks NASA's forecasts of solar eruptions reaching Earth against what happened, back to January 2023. The rules are in `hazard/scorecard.py`, which has no database or network code, and the page explains them too. The `donki_archive` feed downloads the past forecasts on first start and again each week, because NASA sometimes links an arrival to its eruption much later. It needs your own `NASA_API_KEY`: the shared demo key allows too few requests.

## Mars

Every two hours the poller asks NASA for both rovers' photos, position and route (`hazard/mars.py`). Only the latest good copy is kept, in the `snapshots` table, so an outage at NASA never empties the page. Browsers load the photos straight from NASA. The globe uses the Solar System Scope map with its colors toned down, and every planet is turned to its real tilt and time of day.

## Quirks in the data

- **EONET start times are 5 hours early** for the events it takes from GDACS: 91 of 91 wildfires compared, and 18 of 19 floods. Times are saved exactly as sent, and the API corrects them for display.
- **EONET withdrawals can't be detected.** It answers a lookup for a missing event with a server error, so the poller never claims an EONET report was withdrawn.
- **USGS earthquakes can change ID.** `events.source_id` is the first ID we saw, and `aliases` holds all the current ones.
- **USGS includes quarry blasts and explosions.** They are saved as `other_seismic`.
