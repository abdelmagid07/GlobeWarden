"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ago, ALL_HAZARDS, dateTime, getJson, SOURCES,
  type Eruption, type EventCollection, type EventDetail, type Hazard, type SourceStatus, type Space, type Version,
} from "@/lib/hazards";
import { liveMap, type Aurora, type City } from "@/lib/aurora";
import { isLive, isSignals, SIGNALS, type Contact, type Signals } from "@/lib/dsn";
import type { View } from "@/lib/earth";
import type { Mars, Rover } from "@/lib/mars";
import type { SaturnMoons } from "@/lib/moons";
import type { Scorecard } from "@/lib/scorecard";
import { LENGTH, playedAt, sceneAt, STORM, type Storm } from "@/lib/replay";
import type { Focus } from "./Globe";
import Layers, { PERIODS } from "./Layers";
import { Detail, Lists, type Tab } from "./Panels";
import Logo from "./Logo";
import Opening from "./Opening";
import ReplayBar from "./ReplayBar";
import type { EarthView } from "./SolarSystem";
import { Choice } from "./ui";

// The globe needs a real browser, so it is never rendered on the server.
const loadGlobe = () => import("./Globe");
const Globe = dynamic(loadGlobe, { ssr: false });
const SolarSystem = dynamic(() => import("./SolarSystem"), { ssr: false });
const SolarPanel = dynamic(() => import("./SolarPanel"), { ssr: false });
const AuroraPanel = dynamic(() => import("./AuroraPanel"), { ssr: false });
const ReplayPanel = dynamic(() => import("./ReplayPanel"), { ssr: false });
const PLAY_SECONDS = 14;
const NONE: Eruption[] = [];
const NOTHING: Hazard[] = [];
const NO_ROVERS: Rover[] = [];
const SILENCE: Contact[] = [];
const VIEWS: [View, string, string][] = [
  ["live", "Live", "Day and night where they are right now"],
  ["day", "Day", "The whole Earth in daylight"],
  ["night", "Night", "The whole Earth at night"],
];

let opened = false; // the opening plays once per visit, not on the way back from another page

export default function App() {
  const [opening, setOpening] = useState<"dark" | "named" | "dawn" | null>(opened ? null : "dark");
  const [ready, setReady] = useState(false);
  useEffect(() => { loadGlobe(); }, []); // fetched at once, started when the opening allows
  const onNamed = useCallback(() => setOpening("named"), []);
  const onDawn = useCallback(() => setOpening("dawn"), []);
  const onOpened = useCallback(() => { opened = true; setOpening(null); }, []);
  const onReady = useCallback(() => setReady(true), []);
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
  const [tab, setTab] = useState<Tab>("strongest");
  const [layers, setLayers] = useState(false); // the menu is open
  const [far, setFar] = useState(false);       // the globe is zoomed well out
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

  // The replay of a past storm. "at" is how far through it is, in seconds, or null when it is off.
  const [storm, setStorm] = useState<Storm | null>(null);
  const [stormFailed, setStormFailed] = useState(false);
  const [at, setAt] = useState<number | null>(null);
  const [rolling, setRolling] = useState(false);
  const [witness, setWitness] = useState<City | null>(null); // kept in memory only
  const replaying = at !== null;
  const scene = useMemo(() => (storm && at !== null ? sceneAt(storm, at) : null), [storm, at]);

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
    setWatching(false); setLayers(false);
    clock.current = Date.now();
    setAhead(null); setPlaying(false); setSelected(null); setTarget(to); setMounted(true); setTrip((n) => n + 1); setPlace("solar");
  }, []);
  const goEarth = useCallback(() => {
    clock.current = Date.now();
    setAhead(null); setPlaying(false); setTarget(null); setPlace((p) => (p === "solar" ? "leaving" : p));
  }, []);
  const openAurora = useCallback(() => { setSelected(null); goEarth(); setWatching(true); }, [goEarth]);
  const arrived = useCallback(() => setPlace("earth"), []);

  const played = useRef(0);
  const seek = useCallback((to: number) => {
    played.current = Math.max(0, Math.min(LENGTH, to));
    setAt(played.current);
  }, []);
  const startReplay = useCallback(() => {
    setWatching(false); setLayers(false); setSelected(null); setTarget(null); setAhead(null); setPlaying(false); setWitness(null);
    setStormFailed(false);
    seek(0);
    setRolling(!window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    if (!storm) getJson<Storm>("/replay/may-2024.json").then(setStorm).catch(() => setStormFailed(true));
  }, [seek, storm]);
  const endReplay = useCallback(() => {
    // The solar system fades out as it was. Flying home would swing Earth from May to today on the way.
    setAt(null); setRolling(false); setTarget(null); setWitness(null); setPlace("earth");
  }, []);
  // The storm crosses space, then Earth. Going back in time crosses the other way.
  const where = scene?.scene;
  useEffect(() => {
    if (where === "solar") { setTarget(null); setMounted(true); setTrip((n) => n + 1); setPlace("solar"); }
    if (where === "earth") { setTarget(null); setPlace((p) => (p === "solar" ? "leaving" : p)); }
  }, [where]);
  useEffect(() => { if (scene) clock.current = scene.time; }, [scene]);
  // Wait while flying between the two, so nothing happens unseen.
  const flying = place === "leaving";
  useEffect(() => {
    if (!rolling || flying || !storm) return;
    let frame = 0;
    let last = performance.now();
    const tick = (t: number) => {
      seek(played.current + Math.min(0.1, Math.max(0, (t - last) / 1000)));
      last = t;
      if (played.current < LENGTH) frame = requestAnimationFrame(tick);
      else setRolling(false);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [rolling, flying, storm, seek]);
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
    if (!mounted || replaying) return; // the replay keeps its own time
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
  }, [mounted, playing, replaying]);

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
    const onKey = (e: KeyboardEvent) => { if (e.key !== "Escape") return;
      if (layers) { setLayers(false); return; }
      if (replaying) endReplay();
      close(); setTarget(null); setWatching(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close, replaying, endReplay, layers]);

  // On phones the whole panel scrolls, so start each new view at its top.
  const panel = useRef<HTMLElement>(null);
  useEffect(() => { panel.current?.scrollTo(0, 0); }, [selected, target, place, watching, replaying]);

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
    <main className={opening ? `opening-${opening}` : undefined}>
      <div className="stage">
        <div className={place === "solar" || place === "leaving" ? "view gone" : "view"}>
          {opening !== "dark" && <Globe events={events} shown={replaying ? NOTHING : shown} view={storm && replaying ? "day" : view} focus={focus} onSelect={pick}
            aurora={watching ? liveMap(aurora, now) : null} home={watching ? city : where === "earth" ? witness : null} storm={replaying ? storm : null} scene={scene}
            away={place !== "earth"} looking={looking} onFar={setFar} onReady={onReady} />}
        </div>
        {mounted && (
          <div className={place === "earth" ? "view over gone" : "view over"}>
            <SolarSystem key={trip} eruptions={(replaying ? storm?.eruptions : eruptions) ?? NONE} rovers={replaying ? NO_ROVERS : mars?.rovers ?? NO_ROVERS} contacts={listening && isLive(signals, now) ? signals!.contacts : SILENCE} saturn={replaying ? null : saturn} target={replaying ? STORM : target} leaving={place === "leaving"} clock={clock}
              earthView={() => looking.current} onSelect={(to) => { if (!replaying) visit(to); }} onZoomIn={() => { if (!replaying) goEarth(); }} onEarth={arrived} />
          </div>
        )}
        {far && place === "earth" && !replaying && (
          <button className="onward" onClick={() => goSolar(null)}>
            Solar system
            <svg viewBox="0 0 28 12" width="28" height="12" aria-hidden="true"><path d="M0 6H26M20.500 1L26 6L20.500 11" fill="none" stroke="currentColor" strokeWidth="1.300" /></svg>
          </button>
        )}
      </div>

      <aside ref={panel}>
        <header>
          <h1><Logo /></h1>
          <Link href="/about">About</Link>
        </header>
        <div className="scroll" key={replaying ? "replay" : selected ?? target ?? (watching ? "aurora" : place)}>
          {replaying
            ? <ReplayPanel storm={storm} scene={scene} failed={stormFailed} city={witness} onClose={endReplay} onJump={(t) => { setRolling(false); seek(playedAt(t)); }}
                onCity={(c, best) => { setWitness(c); setRolling(false); if (best !== null) seek(playedAt(best)); }} />
            : place === "solar"
            ? <SolarPanel target={target} eruptions={eruptions} space={space} card={card} mars={mars} saturn={saturn} signals={signals} signalsFailed={signalsFailed} now={ahead ?? now} onSelect={visit} onEarth={goEarth} onReplay={startReplay} onAurora={openAurora} />
            : watching
            ? <AuroraPanel aurora={aurora} failed={auroraFailed} city={city} now={now} onCity={setCity} onClose={() => setWatching(false)} />
            : selected
            ? <Detail loading={!current} detail={current?.data ?? null} now={now} onClose={close} />
            : <Lists notable={notable} changes={changes} space={space} now={now} onSelect={setSelected} onEruption={goSolar} onAurora={openAurora} tab={tab} onTab={setTab} onSignals={() => goSolar(SIGNALS)} onReplay={startReplay}
                period={PERIODS.find(([value]) => value === days)![1]} />}
        </div>
        {!replaying && (offline || late.length > 0) && (
          <footer aria-live="polite" title={checks.join("\n")}>
            {offline
              ? <p className="late">{events ? "Can’t reach the server. Showing the last data received." : "Can’t reach the server. Trying again every minute."}</p>
              : late.map((s) => <p key={s.source} className="late">{SOURCES[s.source]} is late: {s.last_success ? `last checked ${ago(s.last_success, now)}` : "not checked yet"}</p>)}
          </footer>
        )}
      </aside>

      <div className="toolbar">
        {replaying ? scene && (
          <ReplayBar at={at} time={scene.time} playing={rolling} onSeek={seek}
            onPlay={() => { if (!rolling && at >= LENGTH) seek(0); setRolling(!rolling); }} />
        ) : (<>
          <div role="group" aria-label="Place" className="choice places">
            <button aria-pressed={place !== "solar"} onClick={goEarth}>Earth</button>
            <button aria-pressed={place === "solar"} onClick={() => { if (place === "earth") goSolar(null); else setTarget(null); }}>Solar system</button>
          </div>
          {place === "solar" ? (
            <div className="end">
              {ahead && <span className="when">{dateTime(new Date(ahead).toISOString())}</span>}
              {end && !listening && (
                <button onClick={() => { if (playing || ahead) { setPlaying(false); setAhead(null); clock.current = Date.now(); } else setPlaying(true); }}>
                  {!(playing || ahead) && <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true"><path d="M2 1L11 6L2 11z" fill="currentColor" /></svg>}
                  {playing || ahead ? "Back to now" : "Play ahead"}
                </button>
              )}
            </div>
          ) : (
            <div className="end">
              <Choice label="Earth view" options={VIEWS} value={view} onChange={setView} />
              <Layers open={layers} onOpen={setLayers} shown={shown} onToggle={toggle} counts={events ? counts : null} days={days} onDays={setDays} />
            </div>
          )}
        </>)}
      </div>
      {opening && <Opening ready={ready} onNamed={onNamed} onDawn={onDawn} onDone={onOpened} />}
    </main>
  );
}
