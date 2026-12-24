"use client";

import { Fragment, useId, useState, type CSSProperties, type ReactNode } from "react";

// The small pieces every panel is made of, so they all look and work the same way.

/** A heading. Anything worth knowing but not worth reading every time folds behind its "i". */
export function Head({ title, note, big, right }: { title: string; note?: ReactNode; big?: boolean; right?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <>
      <div className={big ? "head big" : "head"}>
        <h2>{title}</h2>
        {note && (
          <button className="info" aria-expanded={open} aria-controls={id} aria-label={`About “${title}”`} onClick={() => setOpen(!open)}>
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" /><path d="M7.300 4h1.400v1.500h-1.400z M7.300 7h1.400v5h-1.400z" fill="currentColor" /></svg>
          </button>
        )}
        {right && <span className="right">{right}</span>}
      </div>
      {note && <p id={id} className="hint note" hidden={!open}>{note}</p>}
    </>
  );
}

export type Stat = [label: string, value: ReactNode, sub?: ReactNode];
/** Figures first, what they are underneath. Long values take a whole row. */
export function Stats({ items }: { items: (Stat | false | "" | null | undefined)[] }) {
  return (
    <dl className="stats">
      {items.filter((s) => !!s).map(([label, value, sub]) => (
        <div key={label} className={typeof value === "string" && value.length > 19 ? "wide" : undefined}>
          <dt>{label}</dt>
          <dd>{value}{sub && <small>{sub}</small>}</dd>
        </div>
      ))}
    </dl>
  );
}

const LEVELS = ["#7fd6a4", "#7fd6a4", "#7fd6a4", "#efe3a4", "#ffa629", "#ffa629", "#ff4b2b", "#ff4b2b", "#d767ff"]; // Kp 1 to 9

/** Magnetic activity from 0 to 9, with an optional mark such as the forecast peak. */
export function Gauge({ kp, mark }: { kp: number; mark?: { at: number; label: string } }) {
  const level = Math.round(kp);
  return (
    <div className="gauge" role="img" aria-label={`Activity ${level} of 9${mark ? `, ${mark.label} ${Math.round(mark.at)}` : ""}`}>
      {LEVELS.map((color, i) => <i key={i} style={i < level ? { background: color } : undefined} />)}
      {mark && <b style={{ left: `${(Math.min(9, mark.at) / 9) * 100}%` }} data-side={mark.at > 5 ? "left" : "right"}><span>{mark.label}</span></b>}
    </div>
  );
}

export type Trip = { id: string; part: number; when: string; glancing: boolean };
const TRACK = 252; // the narrowest the track gets, in pixels

/** Solar eruptions on their way from the Sun, each drawn as the front of a cloud. */
export function Lane({ trips, to, onSelect }: { trips: Trip[]; to: "Earth" | "Mars"; onSelect?: (id: string) => void }) {
  const ends: number[] = []; // where the last label in each row stops, so labels never overlap
  const placed = [...trips].sort((a, b) => a.part - b.part).map((t) => {
    const [part, wide] = [Math.min(1, Math.max(0, t.part)), t.when.length * 6.6 + 8];
    let row = ends.findIndex((end) => end < part * TRACK - wide / 2);
    if (row < 0) row = ends.length;
    ends[row] = part * TRACK + wide / 2;
    return { ...t, part, row };
  });
  return (
    <div className="lane" style={{ height: 34 + Math.max(1, ends.length) * 17 }}>
      <i className="sun" /><i className={to.toLowerCase()} />
      {placed.map((t) => {
        const label = `Solar eruption, ${t.when === "due now" ? `due at ${to} by now` : `due at ${to} in ${t.when}`}, ${t.glancing ? "likely a glancing blow" : "could hit directly"}`;
        const inside = (
          <>
            <svg viewBox="0 0 16 30" width="16" height="30" aria-hidden="true"><path d="M4 1Q16 15 4 29" fill="none" stroke="#ffb45e" strokeWidth={t.glancing ? 1.5 : 3.5} /><path d="M1 5Q9 15 1 25" fill="none" stroke="#ffb45e60" /></svg>
            <span style={{ marginTop: t.row * 17 }}>{t.when}</span>
          </>
        );
        const style = { "--part": t.part } as CSSProperties;
        return onSelect
          ? <button key={t.id} style={style} title={label} aria-label={label} onClick={() => onSelect(t.id)}>{inside}</button>
          : <div key={t.id} style={style} title={label}>{inside}<span className="sr-only">{label}</span></div>;
      })}
    </div>
  );
}

/** Time left without the "in": there is little room on the track. */
export function left(iso: string, now: number): string {
  const hours = (Date.parse(iso) - now) / 3_600_000;
  return hours <= 0 ? "due now" : hours < 1 ? "<1 hr" : hours < 48 ? `${Math.round(hours)} hr` : `${Math.round(hours / 24)} days`;
}
export const share = (from: number, to: number, now: number) => (now - from) / (to - from);

/** One choice out of a few. */
export function Choice<T extends string | number>({ label, options, value, onChange, className }: {
  label: string; options: readonly (readonly [T, string, string?])[]; value: T; onChange: (value: T) => void; className?: string;
}) {
  return (
    <div role="group" aria-label={label} className={`choice ${className ?? ""}`}>
      {options.map(([v, text, hint]) => <button key={v} title={hint} aria-pressed={v === value} onClick={() => onChange(v)}>{text}</button>)}
    </div>
  );
}

/** Bars for a few numbers of the same kind. */
export function Bars({ rows, unit }: { rows: { name: string; value: number; color: string }[]; unit: string }) {
  const most = Math.max(...rows.map((r) => r.value));
  return (
    <div className="bars">
      {rows.map((r) => (
        <Fragment key={r.name}>
          <span>{r.name}</span>
          <i aria-hidden="true"><b style={{ width: `${(r.value / most) * 100}%`, background: r.color }} /></i>
          <span>{Math.round(r.value)} {unit}</span>
        </Fragment>
      ))}
    </div>
  );
}
