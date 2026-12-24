"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ago, ALL_HAZARDS, getJson, HAZARDS, SOURCES,
  type EventCollection, type EventDetail, type Hazard, type SourceStatus, type Version,
} from "@/lib/hazards";
import type { View } from "@/lib/earth";
import type { Focus } from "./Globe";
import { Detail, Lists } from "./Panels";
import Symbol from "./Symbol";

// The globe needs a real browser, so it is never rendered on the server.
const Globe = dynamic(() => import("./Globe"), { ssr: false });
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
  const [status, setStatus] = useState<SourceStatus[]>([]);
  const [offline, setOffline] = useState(false);
  const [now, setNow] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<{ key: string; data: EventDetail | null } | null>(null);

  // Refresh every minute. If a refresh fails, keep showing what we already have.
  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      try {
        const [e, c, s] = await Promise.all([
          getJson<EventCollection>(`/api/events?days=${days}`, controller.signal),
          getJson<Version[]>("/api/changes", controller.signal),
          getJson<SourceStatus[]>("/api/status", controller.signal),
        ]);
        setEvents(e); setChanges(c); setStatus(s); setOffline(false);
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

  const close = useCallback(() => setSelected(null), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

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
    return [...storms, ...quakes].slice(0, 6);
  }, [events]);

  const current = selected && detail?.key === selected ? detail : null;
  const focus = useMemo<Focus | null>(() => {
    const place = current?.data?.versions[0].location;
    if (!current?.data || place?.type !== "Point") return null;
    return { key: current.key, at: place.coordinates as [number, number], track: current.data.track };
  }, [current]);

  const toggle = (h: Hazard) =>
    setShown((s) => (s.includes(h) ? s.filter((x) => x !== h) : [...s, h]));

  return (
    <main>
      <aside>
        <header>
          <h1>GlobeWarden</h1>
          <p>Natural hazards around the world, and how the reports about them change.</p>
        </header>
        <div className="scroll" key={selected ?? "lists"}>
          {selected
            ? <Detail loading={!current} detail={current?.data ?? null} now={now} onClose={close} />
            : <Lists notable={notable} changes={changes} now={now} onSelect={setSelected}
                period={PERIODS.find(([value]) => value === days)![1]} />}
        </div>
        <footer aria-live="polite">
          {offline
            ? <p className="late">{events ? "Can’t reach the server. Showing the last data received." : "Can’t reach the server. Trying again every minute."}</p>
            : status.map((s) => (
              <p key={s.source} className={s.late ? "late" : undefined}>
                {SOURCES[s.source]}<span>{s.last_success ? `checked ${ago(s.last_success, now)}` : "not checked yet"}{s.late && ", late"}</span>
              </p>
            ))}
        </footer>
      </aside>

      <div className="stage">
        <Globe events={events} shown={shown} view={view} focus={focus} onSelect={setSelected} />
      </div>

      <div className="toolbar">
        <div className="hazards" role="group" aria-label="Hazards shown">
          {ALL_HAZARDS.map((h) => (
            <button key={h} aria-pressed={shown.includes(h)} onClick={() => toggle(h)}>
              <Symbol hazard={h} />{HAZARDS[h].label}<span>{events ? counts[h].toLocaleString() : ""}</span>
            </button>
          ))}
        </div>
        <label>Past
          <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {PERIODS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <div className="views" role="group" aria-label="Earth view">
          {VIEWS.map(([value, label, hint]) => (
            <button key={value} title={hint} aria-pressed={view === value} onClick={() => setView(value)}>{label}</button>
          ))}
        </div>
      </div>
    </main>
  );
}
