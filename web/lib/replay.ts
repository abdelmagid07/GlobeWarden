import type { Eruption } from "./hazards";

// The great storm of May 2024, from a file built by scripts/build_replay.py.

export type Forecast = { made: string; due: string; glancing: boolean; url: string | null };
export type Storm = {
  start: string; hit: string; end: string;
  eruptions: Eruption[];      // each timed to the arrival that was measured
  forecasts: Forecast[];      // when NASA expected the storm to begin, each time that changed
  shocks: string[];
  kp: { time: string; kp: number }[];
  magnetic: { step: number; values: number[] }; // from 90° north and 180° west, row by row
};

export const STORM = "storm"; // the solar system view that frames the Sun and Earth
const HOUR = 3_600_000;

type Beat = { from: string; to: string; seconds: number; scene: "solar" | "earth"; title: string; text: string };
/**
 * Slow where a lot happens and quick where little does. Each beat starts where the last one ended.
 * The words may only use what was known by the end of their beat.
 */
export const BEATS: Beat[] = [
  { from: "2024-05-08T00:00Z", to: "2024-05-08T05:00Z", seconds: 6, scene: "solar", title: "Two slow eruptions",
    text: "NASA expects two faint clouds only to brush past Earth." },
  { from: "2024-05-08T05:00Z", to: "2024-05-08T16:00Z", seconds: 6, scene: "solar", title: "Two faster ones",
    text: "A sunspot group facing Earth erupts twice. Both clouds are twice as fast." },
  { from: "2024-05-08T16:00Z", to: "2024-05-08T19:00Z", seconds: 8, scene: "solar", title: "The first forecasts",
    text: "New measurements move NASA’s answer by more than half a day." },
  { from: "2024-05-08T19:00Z", to: "2024-05-09T15:00Z", seconds: 7, scene: "solar", title: "Three more",
    text: "Each is faster than the last, and they gain on the slow ones." },
  { from: "2024-05-09T15:00Z", to: "2024-05-09T21:00Z", seconds: 8, scene: "solar", title: "NASA’s final answer",
    text: "It simulates the clouds together, since they can merge. The time barely moves." },
  { from: "2024-05-09T21:00Z", to: "2024-05-10T12:50Z", seconds: 7, scene: "solar", title: "The wait",
    text: "Almost nothing can measure a cloud on its way, so all anyone can do is wait." },
  { from: "2024-05-10T12:50Z", to: "2024-05-10T16:36Z", seconds: 6, scene: "solar", title: "Overdue",
    text: "The forecast time passes and nothing has arrived." },
  { from: "2024-05-10T16:36Z", to: "2024-05-10T21:00Z", seconds: 8, scene: "earth", title: "It hits",
    text: "The first shock shakes Earth’s magnetic field. Asia and Australia have night first." },
  { from: "2024-05-10T21:00Z", to: "2024-05-11T03:00Z", seconds: 8, scene: "earth", title: "Top of the scale",
    text: "Night covers Europe and reaches eastern North America as activity climbs to 9." },
  { from: "2024-05-11T03:00Z", to: "2024-05-11T12:00Z", seconds: 8, scene: "earth", title: "Over the Americas",
    text: "A second shock arrives before the night is over." },
  { from: "2024-05-11T12:00Z", to: "2024-05-12T12:00Z", seconds: 9, scene: "earth", title: "A second night",
    text: "The storm lasts into a second night, then begins to ease." },
];
export const LENGTH = BEATS.reduce((sum, b) => sum + b.seconds, 0);
/** When each beat starts, in seconds of playback. */
export const STARTS = BEATS.map((_, i) => BEATS.slice(0, i).reduce((sum, b) => sum + b.seconds, 0));

/** Activity comes in 3-hour blocks, and the block the storm began in started before it did. */
export function kpAt(storm: Storm, time: number): number {
  const i = Math.max(0, storm.kp.findLastIndex((s) => Date.parse(s.time) <= time));
  const hit = Date.parse(storm.hit);
  return storm.kp[time < hit && hit < Date.parse(storm.kp[i].time) + 3 * HOUR ? i - 1 : i].kp;
}

export type Scene = {
  beat: number; time: number; scene: "solar" | "earth";
  forecasts: Forecast[];       // those already made, oldest first
  due: number;                 // milliseconds until the newest one, negative once it is overdue
  late: number;                // how long after the last forecast the storm really came
  kp: number; peak: number;    // now, and the highest since the storm hit
  shocks: number;              // how many have arrived
};

/** Everything the replay shows, from nothing but how far through it is. So it runs backwards too. */
export function sceneAt(storm: Storm, at: number): Scene {
  const beat = Math.max(0, STARTS.findLastIndex((s) => s <= at));
  const { from, to, seconds, scene } = BEATS[beat];
  const part = Math.min(1, Math.max(0, (at - STARTS[beat]) / seconds));
  const time = Date.parse(from) + (Date.parse(to) - Date.parse(from)) * part;
  const hit = Date.parse(storm.hit);
  const forecasts = storm.forecasts.filter((f) => Date.parse(f.made) <= time);
  return { beat, time, scene, forecasts, due: Date.parse(forecasts.at(-1)!.due) - time,
    late: hit - Date.parse(storm.forecasts.at(-1)!.due), kp: kpAt(storm, time),
    peak: Math.max(...storm.kp.filter((s) => Date.parse(s.time) <= time && Date.parse(s.time) + 3 * HOUR > hit).map((s) => s.kp), 0),
    shocks: storm.shocks.filter((s) => Date.parse(s) <= time).length };
}

/** The other way round: how far through the replay a moment comes. */
export function playedAt(time: number): number {
  const i = Math.max(0, BEATS.findLastIndex((b) => Date.parse(b.from) <= time));
  const [from, to] = [Date.parse(BEATS[i].from), Date.parse(BEATS[i].to)];
  return STARTS[i] + BEATS[i].seconds * Math.min(1, Math.max(0, (time - from) / (to - from)));
}

/** "1 day 4 hr" or "3 hr 46 min". */
export function span(ms: number): string {
  const minutes = Math.round(Math.abs(ms) / 60_000);
  const [days, hours] = [Math.floor(minutes / 1440), Math.floor((minutes % 1440) / 60)];
  if (days) return `${days} ${days === 1 ? "day" : "days"}${hours ? ` ${hours} hr` : ""}`;
  return [hours && `${hours} hr`, (minutes % 60 || !hours) && `${minutes % 60} min`].filter(Boolean).join(" ");
}

/** In the visitor's own time zone, and saying so. */
export const moment = (time: number | string) => new Date(time).toLocaleString(undefined,
  { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
