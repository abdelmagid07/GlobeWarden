import Link from "next/link";
import { ago, dateTime, until, type Space } from "@/lib/hazards";

// NOAA's storm scale starts at Kp 5. Below that, people on the ground notice nothing.
const STORMS = [[9, "extreme storm"], [8, "severe storm"], [7, "strong storm"], [6, "moderate storm"], [5, "minor storm"]] as const;
const storm = (kp: number) => STORMS.find(([from]) => Math.round(kp) >= from)?.[1];
const capital = (text: string) => text[0].toUpperCase() + text.slice(1);

const ICONS = {
  sun: "M12 7L17 12L12 17L7 12z M11 1h2v4h-2z M11 19h2v4h-2z M1 11h4v2H1z M19 11h4v2h-4z",
  field: "M12 3L21 12L12 21L3 12z M12 6L18 12L12 18z",
  asteroid: "M8 3L16 4L21 10L19 18L12 21L4 17L3 9z",
};
const Icon = ({ shape, color }: { shape: keyof typeof ICONS; color: string }) => (
  <svg className="symbol" viewBox="0 0 24 24" width={13} height={13} aria-hidden="true"><path d={ICONS[shape]} fill={color} fillRule="evenodd" /></svg>
);

type Props = { space: Space | null; now: number; onEruption: (id: string) => void; onAurora?: () => void; onSignals: () => void; onReplay?: () => void };

export default function SpaceList({ space, now, onEruption, onAurora, onSignals, onReplay }: Props) {
  if (!space) return null;
  const { kp_now, kp_peak, flare, asteroid, arrivals } = space;
  const ahead = kp_peak && storm(kp_peak.magnitude);
  return (
    <section>
      <h2>Reaching Earth from space</h2>
      <ol>
        {arrivals.slice(0, 2).map((a) => (
          <li key={a.source_id}>
            <button className="row" onClick={() => onEruption(a.source_id)}>
              <Icon shape="sun" color="#ffcf5c" />
              <span>Solar eruption on its way
                <small>{a.speed && `${Math.round(a.speed)} km/s, `}{a.glancing ? "likely a glancing blow" : "could hit directly"}</small></span>
              <time dateTime={a.arrives} title={`NASA predicts ${dateTime(a.arrives)}`}>{Date.parse(a.arrives) < now ? "arrived" : until(a.arrives, now)}</time>
            </button>
          </li>
        ))}
        {kp_now && (
          <li className="row">
            <Icon shape="field" color={storm(kp_now.magnitude) ? "#ffa629" : kp_now.magnitude >= 3.5 ? "#efe3a4" : "#7fd6a4"} />
            <span>{capital(storm(kp_now.magnitude) ?? (kp_now.magnitude >= 3.5 ? "magnetic field unsettled" : "magnetic field calm"))}
              <small>{ahead ? `${capital(ahead)} possible ${Date.parse(kp_peak.time) <= now ? "now" : until(kp_peak.time, now)}` : "No storm forecast in the next 3 days"}</small></span>
            <time title="Geomagnetic activity index, 0 to 9">Kp {Math.round(kp_now.magnitude)}</time>
          </li>
        )}
        {flare && (
          <li className="row">
            <Icon shape="sun" color="#ff8a5c" />
            <span>{flare.title}<small>Strongest in the past 7 days</small></span>
            <time dateTime={flare.time}>{ago(flare.time, now)}</time>
          </li>
        )}
        {asteroid && (
          <li>
            <a className="row" target="_blank" rel="noreferrer"
              href={`https://ssd.jpl.nasa.gov/tools/sbdb_lookup.html#/?sstr=${encodeURIComponent(asteroid.source_id.slice(3).split("@")[0])}`}>
              <Icon shape="asteroid" color="#b8aa98" />
              <span>Asteroid {asteroid.title} passes
                <small>{asteroid.magnitude.toFixed(1)} times the Moon’s distance</small></span>
              <time dateTime={asteroid.time} title={dateTime(asteroid.time)}>{until(asteroid.time, now)}</time>
            </a>
          </li>
        )}
      </ol>
      {onAurora && <div><button className="more line" onClick={onAurora}>Can I see the aurora tonight?</button></div>}
      <div><button className="more line" onClick={onSignals}>Which spacecraft are talking to Earth?</button></div>
      {onReplay && <div><button className="more line" onClick={onReplay}>Replay the great storm of May 2024</button></div>}
      <Link href="/scorecard" className="more">How often are these forecasts right?</Link>
    </section>
  );
}
