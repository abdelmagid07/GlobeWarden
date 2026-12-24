"use client";

import { useMemo, useState } from "react";
import { nights, type City, type Level, type Night } from "@/lib/aurora";
import { BEATS, moment, span, type Scene, type Storm } from "@/lib/replay";
import { Finder, Steps } from "./AuroraPanel";
import { Gauge, Head } from "./ui";

type Props = {
  storm: Storm | null; scene: Scene | null; failed: boolean; city: City | null;
  onCity: (city: City, best: number | null) => void; onJump: (time: number) => void; onClose: () => void;
};

const VERDICTS: Record<Level, string> = { 3: "Overhead", 2: "Low in the sky", 1: "A slim chance", 0: "Out of reach" };
const kpText = (kp: number) => String(Math.round(kp * 10) / 10);

/** The nights of the storm at one place, counting only the hours after it hit. */
export const stormNights = (storm: Storm, city: City): Night[] =>
  nights(city, storm.kp, Date.parse(storm.hit)).filter((n) => n.from < Date.parse(storm.end));
const bestOf = (found: Night[]) => found.reduce<Night | null>((best, n) => (!best || n.level > best.level || (n.level === best.level && n.kp! > best.kp!) ? n : best), null);

function outcome(city: City, best: Night | null): string {
  if (!best) return "It never got dark enough here";
  const pole = city.magnetic > 0 ? "north" : "south";
  if (best.level === 3) return "Auroras could have filled a clear, dark sky";
  if (best.level === 2) return `Auroras could have shown low in the ${pole}, in clear, dark skies`;
  if (best.level === 1) return `Only the brightest displays could have shown, low in the ${pole}`;
  // People reported seeing this storm from as low as 30° magnetic latitude.
  return Math.abs(city.magnetic) >= 30
    ? "Too far by the usual rule, yet some people did report auroras from this far away"
    : "Too close to the equator. Very few reports came from this far away.";
}

export default function ReplayPanel({ storm, scene, failed, city, onCity, onJump, onClose }: Props) {
  const [typed, setTyped] = useState<string | null>(null);
  const found = useMemo(() => (storm && city ? stormNights(storm, city) : []), [storm, city]);
  const best = bestOf(found);
  // A night is named after the evening it began, even if the storm only hit after midnight.
  const day = (n: Night) => new Date(n.from - 12 * 3_600_000).toLocaleDateString(undefined, { timeZone: city!.zone, weekday: "long", month: "short", day: "numeric" });
  const last = scene?.forecasts.at(-1);
  return (
    <section className="detail replay">
      <button className="back" onClick={onClose}>← Back to live</button>
      <Head big title="The great storm of May 2024" note={scene?.scene === "earth"
        ? <>How far the glow reaches is an estimate from measured magnetic activity. The ribbon shapes are made up, and clouds aren’t included. Your city never leaves this browser. Activity: <a href="https://kp.gfz.de" target="_blank" rel="noreferrer">GFZ Potsdam</a>, <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>. How far people saw it: <a href="https://gc.copernicus.org/articles/7/297/2024/" target="_blank" rel="noreferrer">Grandin and others, 2024</a>.</>
        : <>You only see forecasts whose simulations had finished by this moment. The clouds’ positions are estimates, timed to when they really arrived. Data: <a href="https://ccmc.gsfc.nasa.gov/tools/DONKI/" target="_blank" rel="noreferrer">NASA DONKI</a>.</>} />
      {!storm && <p className="hint">{failed ? "Couldn’t load the replay. Go back and try again." : "Loading…"}</p>}
      {storm && scene && last && (
        <>
          {scene.scene === "solar" ? (
            <p className="headline">{scene.due >= 0 ? `Due in ${span(scene.due)}` : `${span(scene.due)} overdue`}
              <small className="under">{last.glancing ? "NASA’s forecast of a glancing blow" : "NASA’s forecast at this moment"}</small></p>
          ) : (
            <p className="headline">Activity {kpText(scene.kp)} of 9
              {scene.beat === 7 && <small className="under">Arrived {span(scene.late)} after NASA’s forecast</small>}</p>
          )}
          {scene.scene === "earth" && <Gauge kp={scene.kp} />}
          <h3 className="beat">{BEATS[scene.beat].title}</h3>
          <p className="about">{BEATS[scene.beat].text}</p>

          {scene.scene === "solar" && (
            <section>
              <h2>When NASA expected it</h2>
              <ol>{scene.forecasts.map((f, i) => (
                <li key={f.made} className="row plain" aria-current={i === scene.forecasts.length - 1}>
                  <span>{f === last ? <ins>{moment(f.due)}</ins> : <del>{moment(f.due)}</del>}</span>
                  <time title={`Simulation finished ${moment(f.made)}`}>{span(scene.time - Date.parse(f.made))} ago</time>
                </li>)).reverse()}</ol>
            </section>
          )}

          {scene.scene === "earth" && (
            <section>
              <h2>Could you have seen it?</h2>
              <Finder city={city} typed={typed} onType={setTyped} onCity={(c) => onCity(c, bestOf(stormNights(storm, c))?.best ?? null)} />
              {typed === null && city && (
                <>
                  <p className="about">{outcome(city, best)}</p>
                  <ol>{found.map((n) => (
                    <li key={n.from}><button className="row plain" onClick={() => onJump(n.best)} title="Show this moment"><span>{day(n)}</span><time><Steps level={n.level} />{VERDICTS[n.level]}</time></button></li>
                  ))}</ol>
                </>
              )}
            </section>
          )}
        </>
      )}
    </section>
  );
}
