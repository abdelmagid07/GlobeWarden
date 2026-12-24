import { LOCAL_NIGHT, subsolarPoint } from "./earth";
import type { Storm } from "./replay";

// The night side of Earth and the auroras of a past storm, drawn as one picture that lies over the
// daytime globe. Building real map tiles for every step would be far too slow to play as a film.

const RAD = Math.PI / 180;
const latitude = (y: number) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y)));
export const CORNERS: [[number, number], [number, number], [number, number], [number, number]] =
  [[-180, 85.0511], [180, 85.0511], [180, -85.0511], [-180, -85.0511]];

/** Magnetic latitude at a place, blended from the four nearest points of the storm's map. */
export function magneticAt({ step, values }: Storm["magnetic"], lat: number, lon: number): number {
  const wide = 360 / step;
  const [x, y] = [(lon + 180) / step, Math.min(180 / step - 1e-6, (90 - lat) / step)];
  const [i, j] = [Math.floor(x), Math.floor(y)];
  const [a, b] = [x - i, y - j];
  const at = (dx: number, dy: number) => values[(j + dy) * wide + ((i + dx) % wide)];
  return (at(0, 0) * (1 - a) + at(1, 0) * a) * (1 - b) + (at(0, 1) * (1 - a) + at(1, 1) * a) * b;
}

/**
 * An estimate of how bright auroras were, 0 to 1. It uses the same limits as the city check
 * (levelFor): faint as far as anyone might see them, then full strength where they are overhead.
 */
export function glowAt(magnetic: number, kp: number): number {
  const edge = 66 - 2 * kp;
  const inside = Math.abs(magnetic) - edge;
  const reach = Math.max(3, 3 * kp - 19);
  if (inside < -reach) return 0;
  if (inside < 0) return 0.4 * (1 + inside / reach) ** 1.3;
  if (inside < 3) return 0.4 + 0.2 * inside;
  return Math.max(0.12, 1 - Math.max(0, inside - 7) / 12);
}

/** Smooth random waves around the globe, the same every time and with no seam at 180°. */
function waves(size: number, count: number, shift: number) {
  const value = (n: number) => { const s = Math.sin((((n % count) + count) % count) * 127.1 + count) * 43758.5453; return s - Math.floor(s); };
  return Float32Array.from({ length: size }, (_, i) => {
    const x = (i / size) * count + shift;
    const [n, f] = [Math.floor(x), x - Math.floor(x)];
    return value(n) + (value(n + 1) - value(n)) * f * f * (3 - 2 * f);
  });
}

export function createNight(magnetic: Storm["magnetic"], large: boolean) {
  const zoom = large ? 3 : 2;
  const across = 2 ** zoom;
  const SMALL = large ? 512 : 256; // the soft shapes are worked out at this size, then stretched
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = across * 256;
  const context = canvas.getContext("2d")!;
  const photo = new OffscreenCanvas(canvas.width, canvas.height);
  const ground = photo.getContext("2d")!;
  ground.fillStyle = "#03050c"; // until the photo arrives, or if it doesn't
  ground.fillRect(0, 0, photo.width, photo.height);
  const loaded = Promise.all(Array.from({ length: across * across }, async (_, n) => {
    const [x, y] = [n % across, Math.floor(n / across)];
    const r = await fetch(LOCAL_NIGHT.replace("{z}", `${zoom}`).replace("{x}", `${x}`).replace("{y}", `${y}`));
    if (r.ok) ground.drawImage(await createImageBitmap(await r.blob()), x * 256, y * 256);
  })).catch(() => {}).then(() => { night.ready = true; });

  const layer = () => {
    const c = new OffscreenCanvas(SMALL, SMALL);
    const drawing = c.getContext("2d")!;
    return { c, drawing, image: drawing.createImageData(SMALL, SMALL) };
  };
  const [shade, glow] = [layer(), layer()];
  // Where each point is never changes, so work that out once.
  const field = Float32Array.from({ length: SMALL * SMALL }, (_, n) =>
    magneticAt(magnetic, latitude((Math.floor(n / SMALL) + 0.5) / SMALL) / RAD, (((n % SMALL) + 0.5) / SMALL) * 360 - 180));

  function draw(time: number, kp: number) {
    const sun = subsolarPoint(time);
    // The glow is the same for every point at one magnetic latitude.
    const bright = Float32Array.from({ length: 901 }, (_, i) => glowAt(i / 10, kp));
    const columns = Float32Array.from({ length: SMALL }, (_, i) => Math.cos((((i + 0.5) / SMALL) * 360 - 180 - sun.lng) * RAD));
    // Real auroras are ribbons with rays in them. Nobody recorded these ribbons, so their shapes
    // are invented. How far from the poles they reach comes from the measured activity.
    const drift = time / 3_600_000;
    const [sway, wander, rays, gaps] = [waves(SMALL, 24, drift * 0.5), waves(SMALL, 60, -drift), waves(SMALL, 170, drift * 2), waves(SMALL, 13, drift * 0.3)];
    const edge = 66 - 2 * kp;
    for (let row = 0, n = 0; row < SMALL; row++) {
      const lat = latitude((row + 0.5) / SMALL);
      const a = Math.sin(lat) * Math.sin(sun.lat * RAD);
      const b = Math.cos(lat) * Math.cos(sun.lat * RAD);
      for (let col = 0; col < SMALL; col++, n++) {
        const height = a + b * columns[col]; // the sine of how high the Sun is
        // The same fade from day to night as the live globe.
        const h = Math.min(1, Math.max(0, (height + 0.208) / 0.313));
        shade.image.data[n * 4 + 3] = 255 * (1 - h * h * (3 - 2 * h));
        // Auroras only show once the Sun is well below the horizon.
        const dark = Math.min(1, Math.max(0, (-0.06 - height) / 0.2));
        const steady = dark && bright[Math.min(900, Math.round(Math.abs(field[n]) * 10))] * dark;
        glow.image.data[n * 4 + 3] = 0;
        if (steady < 0.01) continue;
        const inside = Math.abs(field[n]) - edge;
        const [near, far] = [inside - 3.5 - 4 * (sway[col] - 0.5) - 2 * (wander[col] - 0.5), inside - 9 - 5 * (gaps[col] - 0.5)];
        const ribbon = Math.exp(-near * near / 2.2) * (0.55 + 0.75 * rays[col]) + 0.6 * Math.exp(-far * far / 3) * (0.4 + rays[col]) * (0.3 + gaps[col]);
        const outer = Math.min(1, Math.max(0, (2.5 - inside) / 5)); // 1 beyond the edge, 0 well inside it
        const g = Math.min(1, steady * (outer * (0.55 + 0.5 * rays[col]) + (1 - outer) * (0.3 + ribbon)));
        const green = Math.min(1, Math.max(0, (inside + 1) / 4)); // red and pink on the equator's side
        glow.image.data[n * 4] = 225 - 165 * green + 90 * green * g * g;
        glow.image.data[n * 4 + 1] = 60 + 180 * green;
        glow.image.data[n * 4 + 2] = 105 + 40 * green;
        glow.image.data[n * 4 + 3] = 215 * g;
      }
    }
    shade.drawing.putImageData(shade.image, 0, 0);
    glow.drawing.putImageData(glow.image, 0, 0);
    context.globalCompositeOperation = "copy";
    context.drawImage(photo, 0, 0);
    context.globalCompositeOperation = "destination-in";
    context.drawImage(shade.c, 0, 0, canvas.width, canvas.height);
    context.globalCompositeOperation = "source-over";
    context.drawImage(glow.c, 0, 0, canvas.width, canvas.height);
  }
  const night = { canvas, draw, loaded, ready: false };
  return night;
}
