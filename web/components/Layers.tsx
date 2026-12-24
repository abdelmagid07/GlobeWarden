"use client";

import { useEffect, useRef } from "react";
import { ALL_HAZARDS, HAZARDS, SEVERITY, type Hazard } from "@/lib/hazards";
import Symbol from "./Symbol";
import { Choice } from "./ui";

export const PERIODS = [[1, "24 hours"], [7, "7 days"], [30, "30 days"]] as const;

type Props = {
  open: boolean; onOpen: (open: boolean) => void;
  shown: Hazard[]; onToggle: (hazard: Hazard) => void; counts: Record<Hazard, number> | null;
  days: number; onDays: (days: number) => void;
};

/** What the globe shows, folded into one menu. The page closes it on Escape. */
export default function Layers({ open, onOpen, shown, onToggle, counts, days, onDays }: Props) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) onOpen(false); };
    window.addEventListener("pointerdown", outside);
    return () => window.removeEventListener("pointerdown", outside);
  }, [open, onOpen]);
  const hidden = ALL_HAZARDS.length - shown.length;
  return (
    <div className="layers" ref={box}>
      <button aria-expanded={open} aria-controls="layers" onClick={() => onOpen(!open)}>
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8 1.500L15 5.500L8 9.500L1 5.500z M1 9L8 13L15 9" fill="none" stroke="currentColor" strokeWidth="1.300" /></svg>
        Layers{hidden > 0 && <small>{hidden} off</small>}
      </button>
      {open && (
        <div id="layers" className="menu">
          <h2>Period</h2>
          <Choice label="Time period" options={PERIODS} value={days} onChange={onDays} />
          <h2>On the globe</h2>
          <ul aria-label="Hazards shown">
            {ALL_HAZARDS.map((h) => (
              <li key={h}><button aria-pressed={shown.includes(h)} onClick={() => onToggle(h)}>
                <Symbol hazard={h} /><span>{HAZARDS[h].label}</span>{counts && <span className="count">{counts[h].toLocaleString()}</span>}<i aria-hidden="true" />
              </button></li>
            ))}
          </ul>
          <h2>Earthquake magnitude</h2>
          <ol className="scale" aria-label="Earthquake colors by magnitude">
            {SEVERITY.map((q, i) => (
              <li key={q.from} title={q.label} style={{ borderColor: q.color }}>
                {i === 0 ? "<2.5" : `${q.from}${i === SEVERITY.length - 1 ? "+" : ""}`}
                <span className="sr-only">: {q.label}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
