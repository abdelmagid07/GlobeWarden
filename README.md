<div align="center">

<img src="docs/images/opening.webp" width="100%" alt="The Sun breaks over the edge of Earth, the name Heliowatch appears, and dawn uncovers a live globe marked with earthquakes, fires and storms">

### Live hazards on Earth, and heading for it

Earthquakes, wildfires, solar storms and asteroids on one globe.<br>
It keeps every version of every report, and checks NASA's predictions against what happened.

[![Tests](https://github.com/abdelmagid07/GlobeWarden/actions/workflows/check.yml/badge.svg)](https://github.com/abdelmagid07/GlobeWarden/actions/workflows/check.yml)
![Python 3.13](https://img.shields.io/badge/Python-3.13-0c1015?logo=python&logoColor=ffb45e)
![FastAPI](https://img.shields.io/badge/FastAPI-0c1015?logo=fastapi&logoColor=ffb45e)
![PostgreSQL and PostGIS](https://img.shields.io/badge/PostgreSQL-PostGIS-0c1015?logo=postgresql&logoColor=ffb45e)
![Next.js 16](https://img.shields.io/badge/Next.js-16-0c1015?logo=nextdotjs&logoColor=ffb45e)
![Three.js](https://img.shields.io/badge/Three.js-0c1015?logo=threedotjs&logoColor=ffb45e)
![Terraform](https://img.shields.io/badge/Terraform-AWS-0c1015?logo=terraform&logoColor=ffb45e)

**[See it](#see-it)** · **[Architecture](#architecture)** · **[Forecast results](#can-you-trust-the-forecast)** · **[Problems solved](#problems-worth-reading-about)** · **[Run it](#run-it)**

</div>

---

When an agency updates a report, its live feed replaces the old numbers. An earthquake quietly drops from 3.2 to 2.8. A solar storm due at noon becomes one due at six. If you only see the latest version, you can't tell how much to trust the next one.

**Heliowatch remembers.** It checks data from NASA, NOAA, USGS and others around the clock, saves each change as a new version, and shows it all on a globe you can fly around.

## See it

### Relive the storm of May 2024

The strongest solar storm in 20 years, from the Sun to the auroras, in 80 seconds. At each moment, you see only the forecasts that existed then, crossed out as NASA replaced them.

<img src="docs/images/replay.webp" width="100%" alt="Orange clouds of solar material leave the Sun and sweep over Earth while NASA's predicted arrival times change. The view then moves to Earth, where green auroras reach across North America.">

### Watch a report change

Open any event to see each version Heliowatch saved. This earthquake lost 0.4 of its magnitude a day after it was first saved here.

<img src="docs/images/revised.webp" width="100%" alt="Choosing a revised earthquake flies the globe to Alaska and lists how its magnitude, depth and position changed">

### Leave Earth

Planets are in their real directions, with solar eruptions on their way. Visit Saturn's moons where they are now, or both Mars rovers and their latest photos.

<img src="docs/images/space.webp" width="100%" alt="The view pulls back from Earth to the solar system, then visits Saturn with its moons and Mars with its two rovers">

### Will you see the aurora tonight?

Type a city to get the chances for the next three nights, the best hour, and when it gets dark. The search runs in your browser, so your city is never sent to the server.

<img src="docs/images/aurora.webp" width="100%" alt="Typing Fairbanks flies the globe to Alaska and shows a good chance of auroras">

<table>
<tr>
<td width="50%"><img src="docs/images/signals.webp" alt="A list of spacecraft talking to NASA's antennas, with lines drawn to them across the solar system"><br><b>Who's talking.</b> The spacecraft in contact with NASA's antennas right now, and how long their signals take.</td>
<td width="50%"><img src="docs/images/scorecard.webp" alt="The scorecard page, showing how often forecast eruptions had a recorded arrival"><br><b>The scorecard.</b> Every forecast of an eruption reaching Earth since 2023, against what arrived.</td>
</tr>
<tr>
<td><img src="docs/images/mars.webp" alt="Mars with the positions of Perseverance and Curiosity, and their latest photos"><br><b>Mars.</b> Both rovers in place, their latest photos, and eruptions heading there.</td>
<td><img src="docs/images/saturn.webp" alt="Saturn with its rings and the current positions of its moons"><br><b>Saturn.</b> Its moons where they are now, from NASA's own orbit data.</td>
</tr>
</table>

It works on a phone too:

<img src="docs/images/phone.webp" width="100%" alt="Four phone screens: the live globe, the storm replay, auroras over North America, and Saturn">

## Architecture

<img src="docs/images/architecture.webp" width="100%" alt="Eight public data sources feed a collector on an AWS server. It writes to an append-only PostgreSQL database, which a read-only API serves through CloudFront and Vercel to the browser. GitHub Actions tests and deploys, and backups go to S3.">

| Part | Built with | The interesting bit |
| --- | --- | --- |
| **[Collector](hazard/poller.py)** | Python, httpx | One thread per feed, each on its own timer. One agency going down never delays the others. |
| **[Database](migrations/)** | PostgreSQL, PostGIS | Version history that the database itself refuses to edit or delete |
| **[API](hazard/api.py)** | FastAPI | Every session is read-only, so no bug there can damage the history |
| **[Globe and sky](web/components/Globe.tsx)** | MapLibre, custom WebGL | Real satellite photos, blended by where the Sun is right now |
| **[Solar system](web/components/SolarSystem.tsx)** | Three.js, astronomy-engine | Real directions, tilts and moon positions |
| **[Infrastructure](deploy/aws/main.tf)** | Terraform, AWS, Docker | One command builds it all; another removes it |

### The life of a report

<img src="docs/images/history.webp" width="100%" alt="Each check fetches a feed, compares it, adds a version and updates the map. An Alaskan earthquake revised from magnitude 3.2 to 2.8 keeps both versions.">

A report that disappears isn't simply marked as withdrawn. It has to be missing from two complete checks and be recent enough that it should still be listed. Then the agency has to confirm that it's gone. An outage can never look like good news.

### Deploys that can undo themselves

```mermaid
sequenceDiagram
    participant You
    participant GitHub as GitHub Actions
    participant AWS
    participant Server
    You->>GitHub: Push to main
    GitHub->>GitHub: Run 80 tests, build the site
    GitHub->>AWS: Prove who I am with a short-lived token
    AWS->>Server: Run the update command, and nothing else
    Server->>Server: Back up, start the new version, check health
    alt Healthy
        Server-->>GitHub: Now running the new version
    else Not healthy
        Server->>Server: Return to the old version
        Server-->>GitHub: Failed, with the logs
    end
```

The server has no SSH port open to the internet, and GitHub stores no AWS password. The backup, restore and update scripts were rehearsed on emulated ARM with a copy of the real history, including a release broken on purpose, a damaged backup and a failed backup. [Read the deployment guide →](deploy/README.md)

## Can you trust the forecast?

When the Sun throws a cloud of material at Earth, NASA predicts when it will arrive. Heliowatch checks those predictions, and makes its own with a small model of four fitted numbers.

<img src="docs/images/accuracy.webp" width="100%" alt="Typical error in hours: NASA's simulation 6.6, Heliowatch's model 10.8, average travel time 15.5">

**NASA's simulation wins, and the site says so.** The small model still clearly beats assuming that every eruption takes the average time. Its design was chosen on 2023 and 2024, then tested on arrivals it had not been fitted to. New forecasts are saved before the outcome is known, and the database won't let anyone edit them. [How the test worked →](docs/how-it-works.md#our-own-model)

## Problems worth reading about

<details open>
<summary><b>The database spent longer preparing a query than running it</b></summary>
<br>

A deployment rehearsal on a slow, emulated processor kept timing out on one page. PostgreSQL had overestimated the work and spent 0.7 seconds compiling a query that needed about 0.25 seconds to run. Turning that compilation off for the API cut the query from 1.14 to 0.35 seconds. The fix was [one setting](hazard/api.py); finding it took a slower machine.
</details>

<details>
<summary><b>The opening froze, but only for first-time visitors</b></summary>
<br>

Starting the globe can freeze a new visitor's page for about a second while the browser prepares its graphics. A browser that has been there before has already done that work, so testing in your own never shows it. Measuring in a fresh one did. The freeze couldn't be removed, so the globe now starts once the name is written and the picture is nearly still. [Opening.tsx](web/components/Opening.tsx) then waits for frames to arrive on time before dawn begins.
</details>

<details>
<summary><b>Official data has holes in it</b></summary>
<br>

- After midnight UTC, NOAA's activity feed can skip the whole current day. The collector fills the gap from NOAA's written forecast.
- NASA's EONET lists events from one partner 5 hours early. All 91 wildfires compared had the same error. The saved data stays exactly as sent, and only the display is corrected.
- USGS earthquakes can change their ID, so each event keeps a list of the names it has had.

[More quirks →](docs/how-it-works.md#quirks-in-the-data)
</details>

<details>
<summary><b>GitHub had changed how new repositories identify themselves</b></summary>
<br>

Many guides for connecting GitHub to AWS still show an identity format that repositories created after July 2026 no longer use. [The Terraform](deploy/aws/main.tf) uses the new one, which also stops a later owner of the same name from deploying here.
</details>

## Run it

You need [Docker](https://www.docker.com) and [Node.js 22](https://nodejs.org).

```sh
git clone https://github.com/abdelmagid07/GlobeWarden.git heliowatch
cd heliowatch
cp .env.example .env            # set a password, and a free key from api.nasa.gov
docker compose up -d --build    # database, collector and API

cd web
npm install
npm run dev                     # open http://localhost:3000
```

The globe fills within a couple of minutes. The scorecard takes longer the first time, because it downloads forecasts back to 2023.

<details>
<summary><b>Tests, and other useful commands</b></summary>
<br>

The Python tests need the database running and Python 3.13. They use their own temporary databases.

```sh
python -m venv .venv
.venv/Scripts/python -m pip install -r requirements-dev.txt   # .venv/bin/python on Mac or Linux
.venv/Scripts/python -m pytest

cd web && npm test                                            # needs Node 22.18 or later
```

| To | Run |
| --- | --- |
| Watch the collector | `docker compose logs -f poller` |
| Try the API | Open http://localhost:8000/docs |
| Open the database | `docker compose exec db psql -U hazard` |
| Stop, keeping the data | `docker compose down` |

Adding `-v` to that last command **deletes the collected history**, which can't be downloaded again.
</details>

## Find your way around

```
hazard/       Collector, API, scoring and the arrival model (Python)
migrations/   Database tables and the rules that protect them
web/          The website (Next.js, MapLibre, Three.js)
tests/        Python tests, run against a real PostGIS database
scripts/      Build the storm replay and the list of cities
deploy/       Terraform, backups, restores and updates
docs/         How each feature works, and what is estimated
```

- **[How it works](docs/how-it-works.md):** each feature and feed, and what is measured or estimated
- **[Design document](DESIGN.md):** goals, choices, and what comes next
- **[Deployment guide](deploy/README.md):** AWS and Vercel, step by step, with costs

**Status:** everything shown here works. It isn't hosted at the moment; the steps above run all of it on your own computer.

## Credits

**Data:** [USGS](https://earthquake.usgs.gov), [NASA EONET](https://eonet.gsfc.nasa.gov), [NASA DONKI](https://ccmc.gsfc.nasa.gov/tools/DONKI/), [NASA JPL](https://ssd.jpl.nasa.gov), [NASA's Deep Space Network](https://eyes.nasa.gov/dsn/dsn.html), [NOAA SWPC](https://www.swpc.noaa.gov), [GDACS](https://www.gdacs.org), [GFZ Potsdam](https://kp.gfz.de) (CC BY 4.0) and [GeoNames](https://www.geonames.org) (CC BY 4.0).
**Imagery:** [NASA GIBS](https://earthdata.nasa.gov/gibs), NASA's Blue and Black Marble, and [Solar System Scope](https://www.solarsystemscope.com/textures/) (CC BY 4.0).
**Maps and stars:** [OpenFreeMap](https://openfreemap.org), © OpenStreetMap contributors, and [d3-celestial](https://github.com/ofrohn/d3-celestial) (BSD).

Heliowatch is not affiliated with these agencies, and it is **not a warning service**. In an emergency, follow your local authorities.
