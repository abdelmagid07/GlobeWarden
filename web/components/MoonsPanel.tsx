import { Body } from "astronomy-engine";
import { dateTime, until } from "@/lib/hazards";
import { Head, Stats } from "./ui";
import { fromTheSide, moonFacts, ringTilt, SATELLITES, siteFor, SITES, siteTarget, whenToLook, type SaturnMoons } from "@/lib/moons";

/** The planet and its moons in a row, as they look from Earth right now. */
function SideView({ host, now, saturn }: { host: "Jupiter" | "Saturn"; now: number; saturn: SaturnMoons | null }) {
  const reach = host === "Jupiter" ? 27.5 : 22;
  const x = (radii: number) => 150 + (radii / reach) * 142;
  const size = 142 / reach;
  const ends: number[] = []; // where the text in each row stops, so names never overlap
  const seen = fromTheSide(host, new Date(now), saturn).sort((a, b) => a.across - b.across).map((m) => {
    const [at, wide] = [x(m.across), m.moon.name.length * 6.2];
    const left = Math.max(0, Math.min(300 - wide, at - wide / 2));
    let row = ends.findIndex((end) => end + 6 < left);
    if (row < 0) row = ends.length;
    ends[row] = left + wide;
    return { ...m, at, left, row };
  });
  if (!seen.length) return null;
  const tall = 42 + ends.length * 15;
  return (
    <svg className="route" viewBox={`0 0 300 ${tall}`} role="img"
      aria-label={`From east to west: ${seen.map((m) => `${m.moon.name}${m.hidden ? " (hidden)" : ""}`).join(", ")}`}>
      {host === "Saturn" && <ellipse cx="150" cy="20" rx={size * 2.27} ry={size * 2.27 * Math.sin((ringTilt(new Date(now)) * Math.PI) / 180)} fill="none" stroke="#cfc4b0" />}
      <circle cx="150" cy="20" r={size} fill={host === "Jupiter" ? "#d9b48a" : "#dcc9a0"} />
      {seen.map((m) => (
        <g key={m.moon.name} opacity={m.hidden ? 0.45 : 1}>
          <path d={`M${m.at} 24V${32 + m.row * 15}`} stroke="#98a2ad" strokeWidth="0.5" />
          {!m.hidden && <circle cx={m.at} cy="20" r={1.4 + m.moon.size * 0.7} fill={m.moon.color} />}
          <text x={m.left} y={42 + m.row * 15}>{m.moon.name}</text>
        </g>
      ))}
    </svg>
  );
}

export function PlanetMoons({ host, now, saturn }: { host: "Jupiter" | "Saturn"; now: number; saturn: SaturnMoons | null }) {
  const date = new Date(now);
  const known = host === "Jupiter" || fromTheSide(host, date, saturn).length > 0;
  return (
    <>
      <Stats items={[
        ["See it", whenToLook(host === "Jupiter" ? Body.Jupiter : Body.Saturn, date)],
        host === "Saturn" && ["Rings", `${ringTilt(date).toFixed(0)}° tilt`, "Toward Earth, widest around 2032"],
      ]} />
      <section>
        <Head title="Its moons tonight"
          note={`The view through ${host === "Jupiter" ? "steady binoculars" : "a telescope"}. East is on the left, though some telescopes flip it. You see the moons where they were when their light set off. In the 3D view, their directions are real, but distances are squeezed and sizes enlarged. The map of ${host} isn’t live, so its clouds have moved on.`} />
        {known ? <SideView host={host} now={now} saturn={saturn} /> : <p className="hint">Their positions aren’t available at the moment.</p>}
        <ol className="contacts">{SATELLITES.filter((m) => m.host === host).map((m) => (
          <li key={m.name} className="row plain"><span>{m.name}<small>{m.note}</small></span>
            <time title="How long one orbit takes">{m.days < 10 ? m.days.toFixed(1) : Math.round(m.days)} days</time></li>
        ))}</ol>
      </section>
    </>
  );
}

export function MoonPanel({ target, now, onSelect }: { target: string; now: number; onSelect: (target: string | null) => void }) {
  const site = siteFor(target);
  if (site) {
    return (
      <section className="detail">
        <button className="back" onClick={() => onSelect("Moon")}>← The Moon</button>
        <h2>{site.name}</h2>
        <p className="about">{site.note}</p>
        <Stats items={[
          ["Landed", new Date(site.date).toLocaleDateString(undefined, { dateStyle: "medium", timeZone: "UTC" })],
          ["Country", site.who],
          ["Where", `${Math.abs(site.lat).toFixed(1)}° ${site.lat > 0 ? "north" : "south"}, ${Math.abs(site.lon).toFixed(1)}° ${site.lon > 0 ? "east" : "west"}`, Math.abs(site.lon) > 90 && "On the far side, never seen from Earth"],
        ]} />
      </section>
    );
  }
  const moon = moonFacts(new Date(now));
  return (
    <section className="detail">
      <button className="back" onClick={() => onSelect(null)}>← Solar system</button>
      <h2>The Moon</h2>
      <p className="headline">{moon.phase}</p>
      <p className="about">Lit as it is right now. Turn it to see the far side.</p>
      <Stats items={[
        ["Lit", `${Math.round(moon.lit * 100)}%`],
        ["From Earth", `${(Math.round(moon.km / 100) * 100).toLocaleString()} km`, moon.km < 360_000 ? "Close to its nearest" : moon.km > 404_000 && "Close to its farthest"],
        moon.full && ["Full Moon", until(moon.full.toISOString(), now), dateTime(moon.full.toISOString())],
        moon.dark && ["New Moon", until(moon.dark.toISOString(), now), dateTime(moon.dark.toISOString())],
      ]} />
      <section>
        <h2>Famous landings</h2>
        <ol>{SITES.map((s) => (
          <li key={s.name}><button className="row plain" onClick={() => onSelect(siteTarget(s))}><span>{s.name}</span><time>{s.date.slice(0, 4)}</time></button></li>
        ))}</ol>
      </section>
    </section>
  );
}
