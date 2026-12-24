import { ago, dateTime, until, type Space } from "@/lib/hazards";
import { Gauge, Head, Lane, left, share } from "./ui";

// NOAA's storm scale starts at Kp 5. Below that, people on the ground notice nothing.
const STORMS = [[9, "extreme storm"], [8, "severe storm"], [7, "strong storm"], [6, "moderate storm"], [5, "minor storm"]] as const;
const storm = (kp: number) => STORMS.find(([from]) => Math.round(kp) >= from)?.[1];
const capital = (text: string) => text[0].toUpperCase() + text.slice(1);

type Props = { space: Space | null; now: number; onEruption: (id: string) => void; solar?: boolean };

/** What is on its way from space. The solar system view adds the week's strongest flare. */
export default function SpaceList({ space, now, onEruption, solar }: Props) {
  if (!space) return null;
  const { kp_now, kp_peak, flare, asteroid } = space;
  const arrivals = space.arrivals.slice(0, 4);
  const ahead = kp_peak && storm(kp_peak.magnitude);
  const direct = arrivals.filter((a) => !a.glancing).length;
  return (
    <>
      <section>
        <Head title="Heading for Earth"
          note="Clouds of charged gas thrown off by the Sun. A thick front could hit Earth directly, a thin one should only brush past. The hours left are NASA’s estimates. Positions are too, because nothing tracks a cloud for most of the trip." />
        <Lane to="Earth" onSelect={onEruption} trips={arrivals.map((a) => ({
          id: a.source_id, part: share(Date.parse(a.left_sun), Date.parse(a.arrives), now), when: left(a.arrives, now), glancing: a.glancing }))} />
        <p className="hint">{arrivals.length === 0 ? "No solar eruptions on the way"
          : direct ? `${direct === arrivals.length && direct === 1 ? "It" : direct === arrivals.length ? "All" : direct} could hit directly`
          : arrivals.length === 1 ? "Likely just a glancing blow" : "Likely just glancing blows"}</p>
      </section>
      {kp_now && !solar && (
        <section>
          <Head title={capital(storm(kp_now.magnitude) ?? (kp_now.magnitude >= 3.5 ? "Magnetic field unsettled" : "Magnetic field calm"))}
            right={`Kp ${Math.round(kp_now.magnitude)}`}
            note="Kp measures how disturbed Earth’s magnetic field is, from 0 to 9. NOAA counts 5 and over as a storm, which can bring auroras and trouble power grids and satellites." />
          <Gauge kp={kp_now.magnitude} />
          <p className="hint">{ahead ? `${capital(ahead)} possible ${Date.parse(kp_peak.time) <= now ? "now" : until(kp_peak.time, now)}` : "No storm forecast in the next 3 days"}</p>
        </section>
      )}
      <section className="lines">
        {solar && flare && (
          <p className="line"><span>{flare.title}<small>Strongest this week</small></span><time dateTime={flare.time}>{ago(flare.time, now)}</time></p>
        )}
        {asteroid && (
          <a className="line" target="_blank" rel="noreferrer"
            href={`https://ssd.jpl.nasa.gov/tools/sbdb_lookup.html#/?sstr=${encodeURIComponent(asteroid.source_id.slice(3).split("@")[0])}`}>
            <span>Asteroid {asteroid.title}<small>Passing at {asteroid.magnitude.toFixed(1)} times the Moon’s distance</small></span>
            <time dateTime={asteroid.time} title={dateTime(asteroid.time)}>{until(asteroid.time, now)}</time>
          </a>
        )}
      </section>
    </>
  );
}
