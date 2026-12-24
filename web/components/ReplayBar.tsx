"use client";

import { BEATS, LENGTH, moment, STARTS } from "@/lib/replay";

type Props = { at: number; time: number; playing: boolean; onPlay: () => void; onSeek: (at: number) => void };

/** Play, a timeline, and the key moments along it. */
export default function ReplayBar({ at, time, playing, onPlay, onSeek }: Props) {
  const beat = Math.max(0, STARTS.findLastIndex((s) => s <= at));
  return (
    <div className="timeline" role="group" aria-label="Replay">
      <button onClick={onPlay}>{playing ? "Pause" : at >= LENGTH ? "Play again" : "Play"}</button>
      <button aria-label="Previous moment" disabled={at <= 0} onClick={() => onSeek(STARTS[Math.max(0, at - STARTS[beat] > 1 ? beat : beat - 1)])}>←</button>
      <button aria-label="Next moment" disabled={beat === BEATS.length - 1} onClick={() => onSeek(STARTS[beat + 1])}>→</button>
      <span className="track">
        <i style={{ width: `${(at / LENGTH) * 100}%` }} />
        {STARTS.slice(1).map((s, i) => <b key={s} className={BEATS[i + 1].scene !== BEATS[i].scene ? "hit" : undefined} style={{ left: `${(s / LENGTH) * 100}%` }} />)}
        <input type="range" min={0} max={LENGTH} step={0.1} value={at} aria-label="Point in the storm"
          aria-valuetext={`${moment(time)}, ${BEATS[beat].title}`} onChange={(e) => onSeek(Number(e.target.value))} />
      </span>
      <time>{moment(time)}</time>
    </div>
  );
}
