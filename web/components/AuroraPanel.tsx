"use client";

import { Body, Equator, Horizon, Illumination, Observer } from "astronomy-engine";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  chanceAt, cities, isDark, kpNeeded, liveMap, nearest, nights, search, unpack, type Aurora, type City, type Level, type Night,
} from "@/lib/aurora";
import { Gauge, Head, Stats } from "./ui";

type Props = {
  aurora: Aurora | null; failed: boolean; city: City | null; now: number;
  onCity: (city: City) => void; onClose: () => void;
};

const VERDICTS: Record<Level, string> = { 3: "Good chance", 2: "Possible, low in the sky", 1: "Slim chance", 0: "Not expected" };
const SHORT: Record<Level, string> = { 3: "Good", 2: "Low in sky", 1: "Slim", 0: "Unlikely" };
const verdict = (n: Night) => (n.kp === null ? "No forecast yet" : VERDICTS[n.level]);

function explain(city: City, night: Night): string {
  const pole = city.magnetic > 0 ? "north" : "south";
  const inside = Math.abs(city.magnetic) > 75;
  const look = inside ? (pole === "north" ? "south" : "north") : pole;
  if (night.level === 3) return `Look up, then ${pole}, away from city lights`;
  if (night.level === 2) return `Find a dark spot with a clear view ${look}`;
  if (night.level === 1) return `Only a bright display would show, low in the ${look}`;
  return "Not forecast to come close enough";
}

/** A night's chance as three steps, so a few nights compare at a glance. */
export function Steps({ level }: { level: Level }) {
  return <span className="steps" aria-hidden="true">{[1, 2, 3].map((n) => <i key={n} className={level >= n ? "on" : undefined} />)}</span>;
}

const short = (kp: number) => String(Math.round(kp * 10) / 10);
const clock = (t: number, zone: string) => new Date(t).toLocaleTimeString(undefined, { timeZone: zone, hour: "numeric", minute: "2-digit" });

function moonAt(city: City, time: number): string {
  const [date, observer] = [new Date(time), new Observer(city.lat, city.lon, 0)];
  const spot = Equator(Body.Moon, date, observer, true, true);
  const lit = Math.round(Illumination(Body.Moon, date).phase_fraction * 100);
  return Horizon(date, observer, spot.ra, spot.dec, "normal").altitude < 0 ? "Not up" : `Up, ${lit}% lit`;
}

export default function AuroraPanel({ aurora, failed, city, now, onCity, onClose }: Props) {
  const packed = liveMap(aurora, now)?.grid;
  const grid = useMemo(() => (packed ? unpack(packed) : null), [packed]);
  const [typed, setTyped] = useState<string | null>(null); // null when nobody is typing
  const ahead = useMemo(() => (city && aurora ? nights(city, aurora.slots, now) : []), [city, aurora, now]);
  const [tonight, ...later] = ahead;
  const allNight = tonight && tonight.to - tonight.from >= 23 * 3_600_000;
  const current = city && grid && isDark(city, now) ? Math.round(chanceAt(grid, city.lat, city.lon)) : null;
  const needed = city ? kpNeeded(city.magnetic) : null;
  const name = (n: Night) => (n === tonight ? "Tonight" : new Date(n.from).toLocaleDateString(undefined, { timeZone: city!.zone, weekday: "short" }));
  return (
    <section className="detail">
      <button className="back" onClick={onClose}>← Earth</button>
      <Head big title="Aurora tonight" note={<>The green glow is where NOAA expects auroras in the next hour. The verdict for a city is our reading of NOAA’s activity forecast, and doesn’t include clouds. Activity (Kp) runs from 0 to 9. Times are the city’s own. Your city never leaves this browser. <Link href="/about">Sources</Link></>} />
      <Finder city={city} typed={typed} onType={setTyped} onCity={onCity} />
      {!city && typed === null && <p className="hint">{aurora && !grid ? "NOAA’s live map isn’t available right now." : <><i className="glow" />Auroras expected within the hour</>}</p>}
      {failed && !aurora && <p className="hint">Couldn’t load the forecast. Trying again every few minutes.</p>}
      {typed === null && city && aurora && !tonight && (aurora.slots.length > 0
        ? <p className="about">Not dark enough here for the next few days</p>
        : <p className="hint">NOAA’s forecast isn’t available right now.</p>)}
      {typed === null && city && tonight && (
        <>
          <p className="headline">{verdict(tonight)}</p>
          <p className="about">{tonight.kp === null ? "NOAA hasn’t published activity for these hours yet" : explain(city, tonight)}</p>
          {later.length > 0 && (
            <ol className="nights">{ahead.map((n) => (
              <li key={n.from}><Steps level={n.level} /><b>{name(n)}</b><small>{n.kp === null ? "No forecast" : SHORT[n.level]}</small></li>
            ))}</ol>
          )}
          <Stats items={[
            tonight.level > 0 && ["Best time", tonight.best - now < 600_000 ? "Now" : clock(tonight.best, city.zone)],
            ["Dark", allNight ? "All day and night" : tonight.from <= now ? `Until ${clock(tonight.to, city.zone)}` : `From ${clock(tonight.from, city.zone)}`, !allNight && tonight.from > now && `to ${clock(tonight.to, city.zone)}`],
            current !== null && ["Overhead now", current < 3 ? "Unlikely" : `${current}%`],
            tonight.level > 0 && ["Moon then", moonAt(city, tonight.best)],
          ]} />
          {tonight.kp !== null && (
            <section>
              <Head title="Forecast activity" right={`Kp ${short(tonight.kp)}`} />
              <Gauge kp={tonight.kp} mark={needed !== null && needed > tonight.kp ? { at: needed, label: "needed here" } : undefined} />
              {needed === null && <p className="hint">Too far for even the strongest storms</p>}
            </section>
          )}
        </>
      )}
    </section>
  );
}

type FinderProps = {
  city: City | null; typed: string | null; onType: (typed: string | null) => void; onCity: (city: City) => void;
};

/** While someone types, the box shows their text. Otherwise it always names the chosen city. */
export function Finder({ city, typed, onType, onCity }: FinderProps) {
  const [all, setAll] = useState<Awaited<ReturnType<typeof cities>> | null>(null);
  const [at, setAt] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => { cities().then(setAll).catch(() => setProblem("Couldn’t load the city list. Close this and try again.")); }, []);
  const found = useMemo(() => (all && typed ? search(all, typed) : []), [all, typed]);
  const choose = (c: City) => { setProblem(null); onType(null); onCity(c); box.current?.blur(); };
  const locate = () => {
    setProblem(null);
    navigator.geolocation.getCurrentPosition(
      (p) => { if (all) choose(nearest(all, p.coords.latitude, p.coords.longitude)); },
      () => setProblem("Your browser didn’t share a location. Type a city instead."), { timeout: 10_000, maximumAge: 600_000 });
  };
  return (
    <div className="finder">
      <input ref={box} type="text" role="combobox" aria-label="Your city" placeholder="Your city" autoComplete="off" spellCheck={false}
        aria-expanded={found.length > 0} aria-controls="places" aria-activedescendant={found.length ? `place-${at}` : undefined}
        value={typed ?? (city ? `${city.name}, ${city.region}` : "")}
        onFocus={(e) => e.target.select()} onBlur={() => onType(null)} onChange={(e) => { onType(e.target.value); setAt(0); }}
        onKeyDown={(e) => {
          // The first Escape only drops the search. The page listens for the next one.
          if (e.key === "Escape" && typed !== null) { e.stopPropagation(); onType(null); }
          if (!found.length) return;
          if (e.key === "ArrowDown") { e.preventDefault(); setAt((at + 1) % found.length); }
          if (e.key === "ArrowUp") { e.preventDefault(); setAt((at + found.length - 1) % found.length); }
          if (e.key === "Enter") choose(found[at]);
        }} />
      {/* Browsers only share a location with secure sites. */}
      {typeof window !== "undefined" && window.isSecureContext && all && <button className="more" onClick={locate}>Use my location</button>}
      {found.length > 0 && (
        <ul id="places" role="listbox">{found.map((c, i) => (
          // Pressing must not take focus from the box, which would close the list before the click.
          // Not onPointerEnter: that also fires when the list opens under a resting pointer.
          <li key={`${c.name}${c.lat}${c.lon}`} id={`place-${i}`} role="option" aria-selected={i === at}
            onPointerMove={() => setAt(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(c)}>{c.name}<small>{c.region}</small></li>
        ))}</ul>
      )}
      {all && typed !== null && typed.trim().length > 1 && found.length === 0 && <p className="hint">No match. Small towns may be missing, so try a bigger one nearby.</p>}
      {problem && <p className="hint">{problem}</p>}
    </div>
  );
}
