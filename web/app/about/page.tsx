import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import Logo from "@/components/Logo";

export const metadata: Metadata = { title: "About Heliowatch", description: "What Heliowatch shows, what is estimated, and where the data comes from." };

const To = ({ href, children }: { href: string; children: ReactNode }) => <a href={href} target="_blank" rel="noreferrer">{children}</a>;
const CC = <To href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</To>;

const SOURCES: [string, ReactNode][] = [
  ["Earthquakes", <To key="" href="https://earthquake.usgs.gov">USGS</To>],
  ["Storms, fires, floods", <><To href="https://eonet.gsfc.nasa.gov">NASA EONET</To> and <To href="https://www.gdacs.org">GDACS</To></>],
  ["Solar eruptions", <To key="" href="https://ccmc.gsfc.nasa.gov/tools/DONKI/">NASA DONKI</To>],
  ["Space weather, aurora", <To key="" href="https://www.swpc.noaa.gov">NOAA Space Weather Prediction Center</To>],
  ["May 2024 activity", <><To href="https://kp.gfz.de">GFZ Potsdam</To>, {CC}. Sightings: <To href="https://gc.copernicus.org/articles/7/297/2024/">Grandin and others, 2024</To></>],
  ["Asteroids", <To key="" href="https://cneos.jpl.nasa.gov">NASA JPL</To>],
  ["Spacecraft", <><To href="https://eyes.nasa.gov/dsn/dsn.html">NASA Deep Space Network</To> and <To href="https://ssd.jpl.nasa.gov/horizons/">JPL Horizons</To></>],
  ["Mars photos", <To key="" href="https://mars.nasa.gov">NASA/JPL-Caltech, ASU, MSSS</To>],
  ["Earth from space", <To key="" href="https://earthdata.nasa.gov/gibs">NASA GIBS</To>],
  ["Map labels", <><To href="https://openfreemap.org">OpenFreeMap</To>, <To href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</To></>],
  ["Planet maps", <><To href="https://www.solarsystemscope.com/textures/">Solar System Scope</To>, {CC}, some recolored</>],
  ["Stars, Milky Way", <><To href="https://github.com/ofrohn/d3-celestial">d3-celestial</To> and <To href="https://svs.gsfc.nasa.gov/4851">NASA</To></>],
  ["Places", <><To href="https://www.geonames.org">GeoNames</To>, {CC}</>],
];

export default function About() {
  return (
    <div className="report">
      <Link href="/" className="home" aria-label="Back to the globe"><Logo /></Link>
      <h1>About Heliowatch</h1>
      <p>Live hazards on Earth, and heading for it. Agencies overwrite their reports as they learn more. Heliowatch keeps every version, and checks predictions against what happened.</p>
      <p className="warning"><b>This is not a warning service.</b> Data can be late or wrong. In an emergency, follow your local authorities.</p>

      <section>
        <h2>What’s real and what’s estimated</h2>
        <dl className="sources">
          <dt>Real</dt><dd>Hazard reports, the line between day and night, and the directions of the Sun, Moon, planets and stars</dd>
          <dt>Estimated</dt><dd>Where a solar eruption is on its way, when it arrives (NASA’s predictions, plus our own model’s), and how far auroras reach</dd>
          <dt>Not to scale</dt><dd>Sizes and distances in the solar system. On the spacecraft signal bars, each step is ten times longer.</dd>
          <dt>Left out</dt><dd>Clouds, when checking for auroras</dd>
          <dt>Made up</dt><dd>The shapes of the aurora ribbons and the wisps in solar eruptions</dd>
          <dt>Not live</dt><dd>The satellite photos of Earth and the maps of other worlds</dd>
        </dl>
      </section>

      <section>
        <h2>Sources</h2>
        <dl className="sources">{SOURCES.map(([what, who]) => [<dt key={what}>{what}</dt>, <dd key={`${what}-by`}>{who}</dd>])}</dl>
        <p className="hint">Heliowatch isn’t affiliated with any of these agencies.</p>
      </section>
    </div>
  );
}
