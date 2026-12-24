import type { AddProtocolAction } from "maplibre-gl";

export type View = "live" | "day" | "night";

const GIBS = "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best";
export const DAY = `${GIBS}/BlueMarble_ShadedRelief_Bathymetry/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpeg`;
export const NIGHT = `${GIBS}/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png`;
export const MAX_ZOOM = 8;
// The zoomed-out Earth ships with the site, so the first view never waits on NASA.
export const LOCAL_ZOOM = 3;
export const SIDE = 360; // width of the text column on wide screens, which the globe is centered beside
export const LOCAL_DAY = "/earth/day/{z}/{y}/{x}.jpg";
export const LOCAL_NIGHT = "/earth/night/{z}/{y}/{x}.jpg";
const SIZE = 256;
const RAD = Math.PI / 180;

/** The point on Earth where the sun is directly overhead. Accurate to well under a degree. */
export function subsolarPoint(time: number): { lng: number; lat: number } {
  const days = time / 86_400_000 - 10_957.5; // since noon on 1 January 2000
  const anomaly = (357.529 + 0.98560028 * days) * RAD;
  const longitude = (280.459 + 0.98564736 * days + 1.915 * Math.sin(anomaly) + 0.02 * Math.sin(2 * anomaly)) * RAD;
  const tilt = 23.439 * RAD;
  const ascension = Math.atan2(Math.cos(tilt) * Math.sin(longitude), Math.cos(longitude)) / RAD;
  const sidereal = 280.46062 + 360.98564737 * days;
  const lng = ((((ascension - sidereal) % 360) + 540) % 360) - 180;
  return { lng, lat: Math.asin(Math.sin(tilt) * Math.sin(longitude)) / RAD };
}

/**
 * A longitude to open on: near the sunrise or sunset line, away from the empty
 * middle of the Pacific, and with the Moon in view if it can be.
 */
export function openingLongitude(time: number, moonInView: (lng: number) => boolean): number {
  const fromPacific = (lng: number) => Math.abs((((lng + 160) % 360) + 540) % 360 - 180);
  const { lng } = subsolarPoint(time);
  const score = (offset: number) => fromPacific(lng + offset) / 180
    + (moonInView(lng + offset) ? 0.4 : 0) - Math.abs(Math.abs(offset) - 68) / 60;
  const offsets = Array.from({ length: 16 }, (_, i) => 48 + i * 2).flatMap((o) => [o, -o]);
  return lng + offsets.reduce((best, o) => (score(o) > score(best) ? o : best));
}

/** Where the sun is, seen from above a point: compass direction, and degrees away from overhead. */
export function sunFrom(lng: number, lat: number, time: number): { bearing: number; distance: number } {
  const sun = subsolarPoint(time);
  const [a, b, d] = [lat * RAD, sun.lat * RAD, (sun.lng - lng) * RAD];
  const bearing = Math.atan2(Math.sin(d) * Math.cos(b), Math.cos(a) * Math.sin(b) - Math.sin(a) * Math.cos(b) * Math.cos(d));
  const cosine = Math.sin(a) * Math.sin(b) + Math.cos(a) * Math.cos(b) * Math.cos(d);
  return { bearing: (bearing / RAD + 360) % 360, distance: Math.acos(Math.min(1, Math.max(-1, cosine))) / RAD };
}

/** A new tile address every 5 minutes, so the sunset line keeps moving. */
export const liveTiles = (time: number) => `live://{z}/{x}/{y}/${Math.floor(time / 300_000)}`;

async function pixels(template: string, z: string, x: string, y: string, signal: AbortSignal) {
  const url = template.replace("{z}", z).replace("{x}", x).replace("{y}", y);
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`Satellite tile answered ${response.status}`);
  const context = new OffscreenCanvas(SIZE, SIZE).getContext("2d", { willReadFrequently: true })!;
  context.drawImage(await createImageBitmap(await response.blob()), 0, 0, SIZE, SIZE);
  return context.getImageData(0, 0, SIZE, SIZE);
}

/** Builds one map tile by blending NASA's day and night photos by how high the sun is. */
export const loadLiveTile: AddProtocolAction = async ({ url }, abort) => {
  const [z, x, y, step] = url.slice("live://".length).split("/");
  const local = Number(z) <= LOCAL_ZOOM;
  const [day, night] = await Promise.all([
    pixels(local ? LOCAL_DAY : DAY, z, x, y, abort.signal),
    pixels(local ? LOCAL_NIGHT : NIGHT, z, x, y, abort.signal)]);
  const sun = subsolarPoint(Number(step) * 300_000);
  const across = SIZE * 2 ** Number(z);

  // cos(hour angle) depends only on the column, so work it out once per column.
  const columns = Float32Array.from({ length: SIZE }, (_, i) =>
    Math.cos((((Number(x) * SIZE + i + 0.5) / across) * 360 - 180 - sun.lng) * RAD));
  for (let row = 0; row < SIZE; row++) {
    const mercator = Math.PI * (1 - (2 * (Number(y) * SIZE + row + 0.5)) / across);
    const lat = Math.atan(Math.sinh(mercator));
    const a = Math.sin(lat) * Math.sin(sun.lat * RAD);
    const b = Math.cos(lat) * Math.cos(sun.lat * RAD);
    for (let col = 0; col < SIZE; col++) {
      // Fades from full night (sun 12° below the horizon) to full day (6° above).
      const height = Math.min(1, Math.max(0, (a + b * columns[col] + 0.208) / 0.313));
      const light = height * height * (3 - 2 * height);
      const p = (row * SIZE + col) * 4;
      for (let c = 0; c < 3; c++) {
        day.data[p + c] = day.data[p + c] * light + night.data[p + c] * (1 - light);
      }
    }
  }
  return { data: await createImageBitmap(day) };
};
