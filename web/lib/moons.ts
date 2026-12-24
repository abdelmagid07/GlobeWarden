import { Body, Constellation, Elongation, Equator, Illumination, JupiterMoons, Libration, MoonPhase, Observer, SearchMoonPhase } from "astronomy-engine";
import { Vector3 } from "three";
import { AU_KM, fromEquator, trueSpot } from "./solar";

export type SaturnMoons = { start: string | null; moons: Record<string, [number, number, number][]> };
export type Satellite = {
  name: string; host: "Jupiter" | "Saturn"; km: number; days: number; color: string; size: number; note: string;
};
const RADIUS = { Jupiter: 71_492, Saturn: 60_268 };

export const SATELLITES: Satellite[] = [
  { name: "Io", host: "Jupiter", km: 421_800, days: 1.77, color: "#e8d07a", size: 1.0, note: "The most volcanic world known" },
  { name: "Europa", host: "Jupiter", km: 671_100, days: 3.55, color: "#e9e2d2", size: 0.9, note: "Probably hides an ocean under its ice" },
  { name: "Ganymede", host: "Jupiter", km: 1_070_400, days: 7.15, color: "#a89c8c", size: 1.3, note: "The largest moon in the solar system" },
  { name: "Callisto", host: "Jupiter", km: 1_882_700, days: 16.69, color: "#7f7468", size: 1.2, note: "One of the most cratered surfaces known" },
  { name: "Enceladus", host: "Saturn", km: 238_000, days: 1.37, color: "#ffffff", size: 0.55, note: "Sprays water from cracks in its ice" },
  { name: "Tethys", host: "Saturn", km: 294_700, days: 1.89, color: "#dcdad6", size: 0.65, note: "Has a crater two-fifths of its own width" },
  { name: "Dione", host: "Saturn", km: 377_400, days: 2.74, color: "#cfccc6", size: 0.65, note: "Streaked with bright ice cliffs" },
  { name: "Rhea", host: "Saturn", km: 527_100, days: 4.52, color: "#c2bdb4", size: 0.75, note: "Saturn’s second largest moon" },
  { name: "Titan", host: "Saturn", km: 1_221_900, days: 15.95, color: "#e0a64e", size: 1.2, note: "Has lakes, rivers and rain, but of methane" },
];

/** Where a moon really is from the middle of its planet, in planet radii. Null if we don't know. */
export function moonSpot(moon: Satellite, time: Date, saturn: SaturnMoons | null): Vector3 | null {
  if (moon.host === "Jupiter") {
    // Its light takes over half an hour to get here, but this is where the moon is now.
    const all = JupiterMoons(time);
    const v = { Io: all.io, Europa: all.europa, Ganymede: all.ganymede, Callisto: all.callisto }[moon.name]!;
    return new Vector3(v.x, v.z, -v.y).applyQuaternion(fromEquator).multiplyScalar(AU_KM / RADIUS.Jupiter);
  }
  const path = saturn?.moons[moon.name];
  if (!path || !saturn?.start) return null;
  const hour = (time.getTime() - Date.parse(saturn.start)) / 3_600_000;
  const i = Math.floor(hour);
  if (i < 0 || i + 1 >= path.length) return null;
  const [a, b] = [path[i], path[i + 1]].map(([x, y, z]) => new Vector3(x, z, -y));
  const length = a.length() + (b.length() - a.length()) * (hour - i);
  return a.lerp(b, hour - i).setLength(length / RADIUS.Saturn);
}

/** Moons orbit far out, so distances from the planet are squeezed too. Their order is kept. */
export const squeezeMoon = (radii: number) => 1 + 0.62 * Math.sqrt(Math.max(0, radii - 1)) + (radii > 3 ? 0.45 : 0);

/** How far each moon looks from the planet, left or right, in planet radii, as seen from Earth with north up.
 *  We see them as they were when their light set off, over half an hour ago. */
export function fromTheSide(host: "Jupiter" | "Saturn", time: Date, saturn: SaturnMoons | null) {
  const at = trueSpot(host === "Jupiter" ? Body.Jupiter : Body.Saturn, time).sub(trueSpot(Body.Earth, time));
  const then = new Date(time.getTime() - (at.length() * AU_KM) / 299.792458);
  at.normalize();
  const north = new Vector3(0, 1, 0).applyQuaternion(fromEquator);
  const west = at.clone().cross(north).normalize(); // to the right of someone in the northern hemisphere
  return SATELLITES.filter((m) => m.host === host).flatMap((moon) => {
    const spot = moonSpot(moon, then, saturn);
    if (!spot) return [];
    const [across, depth] = [spot.dot(west), spot.dot(at)];
    return [{ moon, across, hidden: Math.hypot(across, spot.dot(west.clone().cross(at))) < 1 && depth > 0 }];
  });
}

export function whenToLook(body: Body, time: Date): string {
  const { visibility, elongation } = Elongation(body, time);
  if (elongation < 15) return "Too close to the Sun to see now";
  const eq = Equator(body, time, new Observer(0, 0, 0), false, true);
  const when = elongation > 150 ? "Up most of the night" : visibility === "evening"
    ? (elongation > 80 ? "Up for the first half of the night" : "Up in the evening") : elongation > 80 ? "Up for the second half of the night" : "Up before dawn";
  return `${when}, in ${Constellation(eq.ra, eq.dec).name}`;
}

/** How far Saturn's rings are tipped toward Earth, in degrees. */
export const ringTilt = (time: Date) => Math.abs(Illumination(Body.Saturn, time).ring_tilt ?? 0);

export function moonFacts(time: Date) {
  const angle = MoonPhase(time);
  const lit = Illumination(Body.Moon, time).phase_fraction;
  const phase = lit > 0.985 ? "Full Moon" : lit < 0.015 ? "New Moon" : Math.abs(lit - 0.5) < 0.04 ? (angle < 180 ? "First quarter" : "Last quarter")
    : `${angle < 180 ? "Waxing" : "Waning"} ${lit > 0.5 ? "gibbous" : "crescent"}`;
  return { phase, lit, km: Libration(time).dist_km, full: SearchMoonPhase(180, time, 40)?.date ?? null, dark: SearchMoonPhase(0, time, 40)?.date ?? null };
}

export type Site = { name: string; lat: number; lon: number; date: string; who: string; note: string };
/** Places people and machines have landed. Positions are to a tenth of a degree or better. */
export const SITES: Site[] = [
  { name: "Luna 9", lat: 7.1, lon: -64.4, date: "1966-02-03", who: "Soviet Union", note: "The first soft landing, and the first photos from the surface." },
  { name: "Apollo 11", lat: 0.674, lon: 23.473, date: "1969-07-20", who: "United States", note: "Neil Armstrong and Buzz Aldrin became the first people on the Moon." },
  { name: "Apollo 12", lat: -3.012, lon: -23.422, date: "1969-11-19", who: "United States", note: "Pete Conrad and Alan Bean landed a short walk from Surveyor 3, a robot sent two years earlier." },
  { name: "Apollo 14", lat: -3.645, lon: -17.471, date: "1971-02-05", who: "United States", note: "Alan Shepard hit two golf balls here." },
  { name: "Apollo 15", lat: 26.132, lon: 3.634, date: "1971-07-30", who: "United States", note: "The first crew to drive on the Moon." },
  { name: "Apollo 16", lat: -8.973, lon: 15.5, date: "1972-04-21", who: "United States", note: "John Young and Charles Duke explored the lunar highlands." },
  { name: "Apollo 17", lat: 20.191, lon: 30.772, date: "1972-12-11", who: "United States", note: "The last time Apollo took people to the Moon. Gene Cernan and Harrison Schmitt stayed three days." },
  { name: "Chang’e 4", lat: -45.46, lon: 177.6, date: "2019-01-03", who: "China", note: "The first landing on the far side, which never faces Earth." },
  { name: "Chang’e 5", lat: 43.06, lon: -51.92, date: "2020-12-01", who: "China", note: "Brought home the first Moon samples since 1976." },
  { name: "Chandrayaan-3", lat: -69.37, lon: 32.32, date: "2023-08-23", who: "India", note: "The first landing near the south pole." },
  { name: "Chang’e 6", lat: -41.64, lon: -153.99, date: "2024-06-01", who: "China", note: "Brought home the first samples from the far side." },
];
export const siteTarget = (s: Site) => `site:${s.name}`;
export const siteFor = (target: string | null) => SITES.find((s) => siteTarget(s) === target);
export const onMoon = (target: string | null) => target === "Moon" || !!siteFor(target);
