"use client";

import { useState } from "react";

const STEP = 4; // hours per column
const SIZE = 10; // column width
const ROW = 4;

type Props = { errors: number[]; reach: number; tallest: number; color: string; label: string };

/** Hours after the forecast time, in columns: column 0 holds arrivals up to 4 hours late. */
export const columns = (errors: number[]) => {
  const found = new Map<number, number>();
  for (const e of errors) {
    const c = Math.floor(-e / STEP);
    found.set(c, (found.get(c) ?? 0) + 1);
  }
  return found;
};
const range = (c: number) => (c >= 0 ? `${c * STEP} to ${(c + 1) * STEP} hours late` : `${-(c + 1) * STEP} to ${-c * STEP} hours early`);

/** One mark per arrival, stacked by how early or late it came. */
export default function ArrivalChart({ errors, reach, tallest, color, label }: Props) {
  const [over, setOver] = useState<number | null>(null);
  const found = columns(errors);
  const height = tallest * ROW;
  const shown = over !== null ? found.get(over) ?? 0 : 0;
  return (
    <figure className="arrivals">
      <figcaption>
        <i style={{ background: color }} />{label}
        <span aria-live="off">{over !== null && `${shown} arrived ${range(over)}`}</span>
      </figcaption>
      <svg viewBox={`${-reach * SIZE} ${-height} ${2 * reach * SIZE} ${height + 1}`} role="img" onPointerLeave={() => setOver(null)}
        aria-label={`${label}: ${errors.length} arrivals by how early or late they came. The table below has the numbers.`}>
        {[...found].map(([c, n]) => Array.from({ length: n }, (_, i) => (
          <rect key={`${c}/${i}`} x={c * SIZE + 0.5} y={-(i + 1) * ROW + 0.5} width={SIZE - 1} height={ROW - 1}
            fill={color} opacity={over === null || over === c ? 1 : 0.4} />
        )))}
        <line x1={-reach * SIZE} x2={reach * SIZE} y1={0.5} y2={0.5} stroke="#ffffff30" vectorEffect="non-scaling-stroke" />
        <line x1={0} x2={0} y1={-height} y2={0} stroke="#ffffff80" vectorEffect="non-scaling-stroke" />
        {Array.from({ length: 2 * reach }, (_, i) => (
          <rect key={i} x={(i - reach) * SIZE} y={-height} width={SIZE} height={height} fill="transparent"
            onPointerEnter={() => setOver(i - reach)} onPointerDown={() => setOver(i - reach)} />
        ))}
      </svg>
    </figure>
  );
}

export function HourAxis({ reach }: { reach: number }) {
  const ticks = [-48, -24, 0, 24, 48].filter((h) => Math.abs(h) < reach * STEP);
  return (
    <>
      <div className="hours" aria-hidden="true">
        {ticks.map((h) => (
          <span key={h} style={{ left: `${50 + (h / STEP / reach) * 50}%` }}>{h === 0 ? "On time" : `${Math.abs(h)} hr`}</span>
        ))}
      </div>
      <div className="sides" aria-hidden="true"><span>← Arrived early</span><span>Arrived late →</span></div>
    </>
  );
}
