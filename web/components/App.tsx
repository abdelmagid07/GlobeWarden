"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ago, ALL_HAZARDS, dateTime, getJson, HAZARDS, SEVERITY, SOURCES,
  type Eruption, type EventCollection, type EventDetail, type Hazard, type SourceStatus, type Space, type Version,
} from "@/lib/hazards";
import { liveMap, type Aurora, type City } from "@/lib/aurora";
import { isLive, isSignals, SIGNALS, type Contact, type Signals } from "@/lib/dsn";
import type { View } from "@/lib/earth";
import type { Mars, Rover } from "@/lib/mars";
import type { SaturnMoons } from "@/lib/moons";
import type { Scorecard } from "@/lib/scorecard";
import type { Focus } from "./Globe";
import { Detail, Lists } from "./Panels";
import type { EarthView } from "./SolarSystem";
import Symbol from "./Symbol";

// The globe needs a real browser, so it is never rendered on the server.
const Globe = dynamic(() => import("./Globe"), { ssr: false });
const SolarSystem = dynamic(() => import("./SolarSystem"), { ssr: false });
const SolarPanel = dynamic(() => import("./SolarPanel"), { ssr: false });
const AuroraPanel = dynamic(() => import("./AuroraPanel"), { ssr: false });
const PLAY_SECONDS = 14;
const NONE: Eruption[] = [];
const NO_ROVERS: Rover[] = [];
const SILENCE: Contact[] = [];
const PERIODS = [[1, "24 hours"], [7, "7 days"], [30, "30 days"]] as const;
const VIEWS: [View, string, string][] = [
  ["live", "Live", "Day and night where they are right now"],
  ["day", "Day", "The whole Earth in daylight"],
  ["night", "Night", "The whole Earth at night"],
];

export default function App() {
  const [days, setDays] = useState(7);
  const [view, setView] = useState<View>("live");
  const [shown, setShown] = useState<Hazard[]>(ALL_HAZARDS);
  const [events, setEvents] = useState<EventCollection | null>(null);
  const [changes, setChanges] = useState<Version[]>([]);
  const [space, setSpace] = useState<Space | null>(null);
  const [status, setStatus] = useState<SourceStatus[]>([]);
  const [offline, setOffline] = useState(false);
  const [now, setNow] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<{ key: string; data: EventDetail | null } | null>(null);

  // "leaving" is the flight back to Earth, before the globe takes over again.
  const [place, setPlace] = useState<"earth" | "solar" | "leaving">("earth");
  const [target, setTarget] = useState<string | null>(null);
  const [eruptions, setEruptions] = useState<Eruption[] | null>(null);
  const [card, setCard] = useState<Scorecard | null>(null);
  const [mars, setMars] = useState<Mars | null>(null);
  const [saturn, setSaturn] = useState<SaturnMoons | null>(null);
  const [mounted, setMounted] = useState(false);
  const [trip, setTrip] = useState(0); // a new trip starts the solar system afresh, even mid-fade
  const looking = useRef<EarthView>({ lng: 0, lat: 18, pixels: 300 });
  // The moment the solar system shows. Playing ahead moves it; the rest of the page stays at now.
  const clock = useRef(0);
  const [ahead, setAhead] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);

  const [watching, setWatching] = useState(false); // the aurora view is open
  const [aurora, setAurora] = useState<Aurora | null>(null);
  const [auroraFailed, setAuroraFailed] = useState(false);
  const [city, setCity] = useState<City | null>(null); // kept in memory only
  useEffect(() => {
    if (!watching) return;
    const controller = new AbortController();
    const load = () => getJson<Aurora>("/api/aurora", controller.signal)
      .then((a) => { setAurora(a); setAuroraFailed(false); })
      .catch(() => { if (!controller.signal.aborted) setAuroraFailed(true); });
    load();
    const timer = setInterval(load, 300_000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [watching]);

  const [signals, setSignals] = useState<Signals | null>(null);
  const [signalsFailed, setSignalsFailed] = useState(false);
  const listening = isSignals(target);
  useEffect(() => {
    if (!listening) return;
    const controller = new AbortController();
    const load = () => getJson<Signals>("/api/signals", controller.signal)
      .then((s) => { setSignals(s); setSignalsFailed(false); setNow(Date.now()); })
      .catch(() => { if (!controller.signal.aborted) setSignalsFailed(true); });
    load();
    const timer = setInterval(load, 60_000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [listening]);
  /** Signals only make sense live, so they stop any playing ahead. */
  const visit = useCallback((to: string | null) => {
    if (isSignals(to)) { clock.current = Date.now(); setAhead(null); setPlaying(false); }
    setTarget(to);
  }, []);

  const goSolar = useCallback((to: string | null) => {
    setWatching(false);
    clock.current = Date.now();
    setAhead(null); setPlaying(false); setSelected(null); setTarget(to); setMounted(true); setTrip((n) => n + 1); setPlace("solar");
  }, []);
  const goEarth = useCallback(() => {
    clock.current = Date.now();
    setAhead(null); setPlaying(false); setTarget(null); setPlace((p) => (p === "solar" ? "leaving" : p));
  }, []);
  const arrived = useCallback(() => setPlace("earth"), []);
  useEffect(() => {
    if (place !== "earth") return;
    const timer = setTimeout(() => setMounted(false), 700); // once it has faded out
    return () => clearTimeout(timer);
  }, [place]);

  useEffect(() => {
    if (!mounted) return;
    const controller = new AbortController();
    const load = () => getJson<Eruption[]>("/api/eruptions", controller.signal).then(setEruptions)
      .catch(() => { if (!controller.signal.aborted) setEruptions((e) => e ?? []); });
    load();
    getJson<Mars>("/api/mars", controller.signal).then(setMars).catch(() => {});
    getJson<SaturnMoons>("/api/saturn", controller.signal).then(setSaturn).catch(() => {});
    // Only adds a line about past forecasts, so the page works without it.
    getJson<Scorecard>("/api/scorecard", controller.signal).then(setCard).catch(() => {});
    const timer = setInterval(load, 300_000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [mounted]);

  // The last arrival still to come, plus a few hours to watch it pass.
  const end = useMemo(() => {
    const due = (eruptions ?? []).flatMap((e) => (e.arrives ? [Date.parse(e.arrives)] : [])).filter((t) => t > now);
    return due.length ? Math.max(...due) + 8 * 3_600_000 : null;
  }, [eruptions, now]);
  useEffect(() => {
    if (!mounted) return;
    if (!playing || !end) {
      if (ahead !== null) return;
      const timer = setInterval(() => { clock.current = Date.now(); }, 1000);
      return () => clearInterval(timer);
    }
    const from = Date.now();
    const began = performance.now();
    let frame = 0;
    let shown = 0;
    const tick = (t: number) => {
      const part = Math.min(1, (t - began) / 1000 / PLAY_SECONDS);
      clock.current = from + (end - from) * part;
      if (t - shown > 120 || part === 1) { shown = t; setAhead(clock.current); }
      if (part < 1) frame = requestAnimationFrame(tick);
      else setPlaying(false);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only starting or stopping matters
  }, [mounted, playing]);

  // Refresh every minute. If a refresh fails, keep showing what we already have.
  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      try {
        const [e, c, s, sp] = await Promise.all([
          getJson<EventCollection>(`/api/events?days=${days}`, controller.signal),
          getJson<Version[]>("/api/changes", controller.signal),
          getJson<SourceStatus[]>("/api/status", controller.signal),
          getJson<Space>("/api/space", controller.signal),
        ]);
        setEvents(e); setChanges(c); setStatus(s); setSpace(sp); setOffline(false);
      } catch {
        if (!controller.signal.aborted) setOffline(true);
      }
      if (!controller.signal.aborted) setNow(Date.now());
    };
    load();
    const timer = setInterval(load, 60_000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [days]);

  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    getJson<EventDetail>(`/api/events/${selected}`, controller.signal)
      .then((data) => setDetail({ key: selected, data }))
      .catch(() => { if (!controller.signal.aborted) setDetail({ key: selected, data: null }); });
    return () => controller.abort();
  }, [selected]);

  const pick = useCallback((key: string | null) => {
    setSelected(key);
    if (key) setWatching(false);
  }, []);
  const close = useCallback(() => setSelected(null), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { close(); setTarget(null); setWatching(false); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

  // On phones the whole panel scrolls, so start each new view at its top.
  const panel = useRef<HTMLElement>(null);
  useEffect(() => { panel.current?.scrollTo(0, 0); }, [selected, target, place, watching]);

  const counts = useMemo(() => {
    const total = Object.fromEntries(ALL_HAZARDS.map((h) => [h, 0])) as Record<Hazard, number>;
    for (const f of events?.features ?? []) total[f.properties.hazard]++;
    return total;
  }, [events]);

  // Active storms first, then the strongest earthquakes.
  const notable = useMemo(() => {
    if (!events) return null;
    const all = events.features.map((f) => f.properties);
    const storms = all.filter((e) => e.hazard === "storm" && !e.ended);
    const quakes = all.filter((e) => e.hazard === "earthquake" && e.magnitude !== null)
      .sort((a, b) => b.magnitude! - a.magnitude!);
    return [...storms, ...quakes].slice(0, 4);
  }, [events]);

  const current = selected && detail?.key === selected ? detail : null;
  const focus = useMemo<Focus | null>(() => {
    const place = current?.data?.versions[0].location;
    if (!current?.data || place?.type !== "Point") return null;
    return { key: current.key, at: place.coordinates as [number, number], track: current.data.track };
  }, [current]);

  const toggle = (h: Hazard) =>
    setShown((s) => (s.includes(h) ? s.filter((x) => x !== h) : [...s, h]));

  const late = status.filter((s) => s.late);
  const checks = status.map((s) =>
    `${SOURCES[s.source]}: ${s.last_success ? `checked ${ago(s.last_success, now)}` : "not checked yet"}`);

  return (
    <main>
      <div className="stage">
        <div className={place === "solar" || place === "leaving" ? "view gone" : "view"}>
          <Globe events={events} shown={shown} view={view} focus={focus} onSelect={pick}
            aurora={watching ? liveMap(aurora, now) : null} home={watching ? city : null}
            away={place !== "earth"} looking={looking} onLeave={() => goSolar(null)} />
        </div>
        {mounted && (
          <div className={place === "earth" ? "view over gone" : "view over"}>
            <SolarSystem key={trip} eruptions={eruptions ?? NONE} rovers={mars?.rovers ?? NO_ROVERS} contacts={listening && isLive(signals, now) ? signals!.contacts : SILENCE} saturn={saturn} target={target} leaving={place === "leaving"} clock={clock}
              earthView={() => looking.current} onSelect={visit} onZoomIn={goEarth} onEarth={arrived} />
          </div>
        )}
      </div>

      <aside ref={panel}>
        <header>
          <h1>Heliowatch</h1>
          <p>Hazards on Earth, and heading for it</p>
        </header>
        <div className="scroll" key={selected ?? target ?? (watching ? "aurora" : place)}>
          {place === "solar"
            ? <SolarPanel target={target} eruptions={eruptions} space={space} card={card} mars={mars} saturn={saturn} signals={signals} signalsFailed={signalsFailed} now={ahead ?? now} onSelect={visit} onEarth={goEarth} />
            : watching
            ? <AuroraPanel aurora={aurora} failed={auroraFailed} city={city} now={now} onCity={setCity} onClose={() => setWatching(false)} />
            : selected
            ? <Detail loading={!current} detail={current?.data ?? null} now={now} onClose={close} />
            : <Lists notable={notable} changes={changes} space={space} now={now} onSelect={setSelected} onEruption={goSolar} onAurora={() => { setSelected(null); setWatching(true); }} onSignals={() => goSolar(SIGNALS)}
                period={PERIODS.find(([value]) => value === days)![1]} />}
        </div>
        <footer aria-live="polite" title={checks.join("\n")}>
          {offline
            ? <p className="late">{events ? "Can’t reach the server. Showing the last data received." : "Can’t reach the server. Trying again every minute."}</p>
            : late.length > 0
              ? late.map((s) => <p key={s.source} className="late">{SOURCES[s.source]} is late: {s.last_success ? `last checked ${ago(s.last_success, now)}` : "not checked yet"}</p>)
              : status.length > 0 && <p>All {status.length} agencies’ feeds are up to date</p>}
        </footer>
      </aside>

      <div className="toolbar">
        <div role="group" aria-label="View" className="places">
          <button aria-pressed={place !== "solar"} onClick={goEarth}>Earth</button>
          <button aria-pressed={place === "solar"} onClick={() => { if (place === "earth") goSolar(null); else setTarget(null); }}>Solar system</button>
        </div>
        {place === "solar" ? (
          <>
            <div className="time">
              {end && !listening && <button onClick={() => { if (playing || ahead) { setPlaying(false); setAhead(null); clock.current = Date.now(); } else setPlaying(true); }}>
                {playing || ahead ? "Back to now" : "Play ahead to arrival"}</button>}
              <span>{ahead ? `${dateTime(new Date(ahead).toISOString())}, predicted` : "Showing now"}</span>
            </div>
            <span className="scale-note">Directions are real. Sizes and distances aren’t to scale.</span>
          </>
        ) : (
          <>
        <div role="group" aria-label="Hazards shown">
          {ALL_HAZARDS.map((h) => (
            <button key={h} aria-pressed={shown.includes(h)} onClick={() => toggle(h)}
              title={events ? `${counts[h].toLocaleString()} shown` : undefined}>
              <Symbol hazard={h} />{HAZARDS[h].label}
            </button>
          ))}
        </div>
        <ol className="scale" aria-label="Earthquake colors by magnitude">
          {SEVERITY.map((q, i) => (
            <li key={q.from} title={q.label} style={{ borderColor: q.color }}>
              {i === 0 ? "<2.5" : `${q.from}${i === SEVERITY.length - 1 ? "+" : ""}`}
              <span className="sr-only">: {q.label}</span>
            </li>
          ))}
        </ol>
        <div className="end">
          <select aria-label="Time period" value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {PERIODS.map(([value, label]) => <option key={value} value={value}>Past {label}</option>)}
          </select>
          <div role="group" aria-label="Earth view" className="views">
            {VIEWS.map(([value, label, hint]) => (
              <button key={value} title={hint} aria-pressed={view === value} onClick={() => setView(value)}>{label}</button>
            ))}
          </div>
        </div>
          </>
        )}
      </div>
    </main>
  );
}
