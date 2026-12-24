import { sunFrom } from "./earth";

export type AuroraMap = { for: string; grid: string };
export type Aurora = { map: AuroraMap | null; checked_at: string | null; slots: { time: string; kp: number }[] };
export type City = { name: string; region: string; lat: number; lon: number; magnetic: number; zone: string };

// --- Cities. The list comes with the site, so what someone types never leaves their browser. ---

const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ø/g, "o").replace(/Ø/g, "O")
  .replace(/ł/g, "l").replace(/Ł/g, "L").replace(/æ/g, "ae").replace(/ð/g, "d").replace(/[’'.]/g, "").toLowerCase();

let list: Promise<(City & { key: string })[]> | null = null;
export function cities() {
  list ??= fetch("/cities.txt").then(async (r) => {
    if (!r.ok) throw new Error(`The city list answered ${r.status}`);
    const [zones, ...rows] = (await r.text()).trimEnd().split("\n");
    const zone = zones.split(" ");
    return rows.map((row) => {
      const [name, region, lat, lon, magnetic, z] = row.split("|");
      return { name, region, lat: +lat, lon: +lon, magnetic: +magnetic, zone: zone[+z], key: plain(`${name}, ${region}`) };
    });
  }).catch((e) => { list = null; throw e; }); // so the next try starts over
  return list;
}

/** Biggest first, as the list already is. "columbus oh" and "columbus, ohio" both work. */
export function search(all: (City & { key: string })[], typed: string): City[] {
  const [first, ...rest] = plain(typed).split(/[\s,]+/).filter(Boolean);
  if (!first) return [];
  const start = plain(typed).trim().replace(/\s*,\s*/g, ", ");
  const exact = all.filter((c) => c.key.startsWith(start));
  const loose = all.filter((c) => c.key.startsWith(first) && rest.every((w) => c.key.includes(` ${w}`)));
  return [...new Set([...exact, ...loose])].slice(0, 6);
}

export function nearest(all: City[], lat: number, lon: number): City {
  const squash = Math.cos((lat * Math.PI) / 180);
  const away = (c: City) => (c.lat - lat) ** 2 + ((((c.lon - lon + 540) % 360) - 180) * squash) ** 2;
  return all.reduce((best, c) => (away(c) < away(best) ? c : best));
}

// --- Chances ---

const HOUR = 3_600_000;
const DARK = 100; // degrees the Sun must be from overhead: 10° below the horizon
export const isDark = (c: City, time: number) => sunFrom(c.lon, c.lat, time).distance > DARK;

/** 3 = could be overhead, 2 = low in the sky, 1 = a slim chance, 0 = out of reach. */
export type Level = 0 | 1 | 2 | 3;

/**
 * NOAA's rule of thumb: auroras reach 66° magnetic latitude when the field is calm, and 2°
 * farther from the pole for each step of the Kp index. They show low in the sky from a little
 * beyond that, and strong storms from much farther. The last limit is set to reach the latitudes
 * on NOAA's storm scale: 50° at Kp 7, 45° at Kp 8 and 40° at Kp 9.
 */
export function levelFor(magnetic: number, kp: number): Level {
  const short = 66 - 2 * kp - Math.abs(magnetic);
  if (short <= 0) return Math.abs(magnetic) > 75 ? 2 : 3; // beyond 75° the ring lies toward the equator
  return short <= 2 ? 2 : short <= Math.max(3, 3 * kp - 19) ? 1 : 0;
}

/** The weakest activity that would give any chance, if there is one. Kp comes in thirds. */
export function kpNeeded(magnetic: number): number | null {
  for (let third = 0; third <= 27; third++) if (levelFor(magnetic, third / 3) > 0) return third / 3;
  return null;
}

/** NOAA's map says where auroras will be within the hour, so an old copy means nothing. */
export const liveMap = (aurora: Aurora | null, now: number) =>
  aurora?.map && Date.parse(aurora.map.for) > now - 2 * HOUR ? aurora.map : null;

// kp is null for a night the forecast doesn't cover, so it is never mistaken for a quiet one.
export type Night = { from: number; to: number; level: Level; best: number; kp: number | null };

/** The nights NOAA's forecast covers, each with its best moment. */
export function nights(c: City, slots: Aurora["slots"], now: number): Night[] {
  const found: Night[] = [];
  if (!slots.length || !now) return found;
  const end = Date.parse(slots.at(-1)!.time) + 3 * HOUR;
  const step = HOUR / 6;
  let night: Night | null = null;
  for (let t = now; t < end; t += step) {
    // In a polar winter the night never ends, so start a new one every 24 hours.
    if (!isDark(c, t) || (night && t - night.from >= 24 * HOUR)) night = null;
    if (!isDark(c, t)) continue;
    const slot = slots.find((s) => t >= Date.parse(s.time) && t < Date.parse(s.time) + 3 * HOUR);
    if (!night) found.push((night = { from: t, to: t, level: 0, best: t, kp: null }));
    night.to = t + step;
    if (!slot) continue;
    // The best chance, then the strongest activity, then the darkest moment, which is nearest
    // midnight. Under the oval even quiet nights will do, so there midnight matters most.
    const level = levelFor(c.magnetic, slot.kp);
    const gain = level - night.level || (level === 3 ? 0 : slot.kp - (night.kp ?? -1))
      || sunFrom(c.lon, c.lat, t).distance - sunFrom(c.lon, c.lat, night.best).distance;
    if (night.kp === null || gain > 0) Object.assign(night, { kp: slot.kp, best: t, level });
  }
  // The forecast stops partway through the last night, which could miss its best hours.
  if (night && found.length > 1) found.pop();
  return found.filter((n) => n.to - n.from >= HOUR / 2);
}

// --- The live map ---

export const WIDE = 360;
export function unpack(packed: string): Uint8Array {
  return Uint8Array.from(atob(packed), (c) => c.charCodeAt(0));
}

/** The chance overhead at a place, blended from the four nearest points of the map. */
export function chanceAt(grid: Uint8Array, lat: number, lon: number): number {
  const [x, y] = [(((lon + 180) % 360) + 360) % 360, Math.min(179.999, Math.max(0, 90 - lat))];
  const [i, j] = [Math.floor(x), Math.floor(y)];
  const [a, b] = [x - i, y - j];
  const at = (dx: number, dy: number) => grid[(j + dy) * WIDE + ((i + dx) % WIDE)];
  return (at(0, 0) * (1 - a) + at(1, 0) * a) * (1 - b) + (at(0, 1) * (1 - a) + at(1, 1) * a) * b;
}

let shown: Uint8Array | null = null;
export const showOnGlobe = (grid: Uint8Array) => { shown = grid; };

/** Draws one map tile of the glow, for addresses like aurora://z/x/y/version. */
export async function loadAuroraTile({ url }: { url: string }): Promise<{ data: ArrayBuffer }> {
  const [z, x, y] = url.slice("aurora://".length).split("/").map(Number);
  const size = 128;
  const canvas = new OffscreenCanvas(size, size);
  const context = canvas.getContext("2d")!;
  const image = context.createImageData(size, size);
  for (let j = 0; shown && j < size; j++) {
    const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + (j + 0.5) / size)) / 2 ** z))) * 180) / Math.PI;
    if (Math.abs(lat) < 30) continue;
    for (let i = 0; i < size; i++) {
      const chance = chanceAt(shown, lat, ((x + (i + 0.5) / size) / 2 ** z) * 360 - 180);
      const strength = Math.min(1, Math.max(0, chance - 3) / 85);
      if (!strength) continue;
      const glow = strength ** 0.8;
      image.data.set([30 + 130 * glow ** 3, 200 + 50 * glow, 120 + 50 * glow, 175 * glow], (j * size + i) * 4);
    }
  }
  context.putImageData(image, 0, 0);
  return { data: await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer() };
}
