"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ago, ALL_HAZARDS, cleanTitle, getJson, HAZARDS, SOURCES,
  type EventCollection, type EventDetail, type Hazard, type SourceStatus, type Version,
} from "@/lib/hazards";
import type { Focus } from "./Globe";
import { Changes, Detail } from "./Panels";

// The globe needs a real browser, so it is never rendered on the server.
const Globe = dynamic(() => import("./Globe"), { ssr: false });
const PERIODS = [[1, "24 hours"], [7, "7 days"], [30, "30 days"]] as const;

export default function App() {
  const [days, setDays] = useState(7);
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
      <Globe events={events} shown={shown} focus={focus} onSelect={setSelected} />

      <header>
        <h1>GlobeWarden</h1>
        <p>Natural hazards right now, and how each report changed.</p>
        <div className="periods" role="group" aria-label="Time period">
          {PERIODS.map(([value, label]) => (
            <button key={value} aria-pressed={days === value} onClick={() => setDays(value)}>{label}</button>
          ))}
        </div>
        <ul className="legend">
          {ALL_HAZARDS.map((h) => (
            <li key={h}>
              <button aria-pressed={shown.includes(h)} onClick={() => toggle(h)}>
                <i style={{ background: HAZARDS[h].color }} />
                {HAZARDS[h].label}
                <span>{events ? counts[h].toLocaleString() : "–"}</span>
              </button>
            </li>
          ))}
        </ul>
      </header>

      {selected
        ? <Detail key={selected} loading={!current} detail={current?.data ?? null} now={now} onClose={close} />
        : <Changes changes={changes} now={now} loading={!events && !offline} onSelect={setSelected} />}

      <footer aria-live="polite">
        {offline
          ? <span className="late">{events ? "Can’t reach the server. Showing the last data received." : "Can’t reach the server. Trying again every minute."}</span>
          : status.map((s) => (
            <span key={s.source} className={s.late ? "late" : undefined}>
              {SOURCES[s.source]} {s.last_success ? `checked ${ago(s.last_success, now)}` : "not checked yet"}{s.late && " (late)"}
            </span>
          ))}
      </footer>
      <h2 className="sr-only">{current?.data ? cleanTitle(current.data.versions[0].title) : ""}</h2>
    </main>
  );
}
