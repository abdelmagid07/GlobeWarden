import { Body, GeoMoon, HelioVector, RotationAxis, SiderealTime } from "astronomy-engine";
import { Matrix4, Quaternion, Vector3 } from "three";
import type { Eruption } from "./hazards";

// Coordinates: the Sun is at the center, y points to the north of the planets' plane,
// and distances are squeezed (see squeeze) so that Mercury and Neptune fit in one view.

export const AU_KM = 149_597_870.7;
const RAD = Math.PI / 180;
const TILT = 23.4393 * RAD; // Earth's axis against the planets' plane

export type World = {
  name: string; body: Body; days: number; radius: number; texture: string; note: string;
};
export const WORLDS: World[] = [
  { name: "Mercury", body: Body.Mercury, days: 87.97, radius: 0.17, texture: "mercury", note: "No real atmosphere, so solar eruptions strike its surface almost directly." },
  { name: "Venus", body: Body.Venus, days: 224.7, radius: 0.3, texture: "venus", note: "The hottest planet, under a permanent layer of cloud." },
  { name: "Earth", body: Body.Earth, days: 365.26, radius: 0.34, texture: "earth", note: "Its magnetic field turns most solar eruptions aside." },
  { name: "Mars", body: Body.Mars, days: 686.98, radius: 0.24, texture: "mars", note: "Home to working rovers. With no global magnetic field, it is exposed to solar storms." },
  { name: "Jupiter", body: Body.Jupiter, days: 4332.6, radius: 0.95, texture: "jupiter", note: "The largest planet, with radiation belts that can damage spacecraft." },
  { name: "Saturn", body: Body.Saturn, days: 10759, radius: 0.78, texture: "saturn", note: "Its rings are mostly water ice." },
  { name: "Uranus", body: Body.Uranus, days: 30687, radius: 0.52, texture: "uranus", note: "It orbits tipped over on its side." },
  { name: "Neptune", body: Body.Neptune, days: 60190, radius: 0.5, texture: "neptune", note: "The farthest planet from the Sun." },
];

/** Square root of the distance: keeps every order and direction right, but not proportions. */
export const squeeze = (au: number) => 10 * Math.sqrt(Math.max(0, au));

/** From astronomy-engine's axes (tied to Earth's equator) to ours. */
export const fromEquator = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -TILT);
const convert = (v: { x: number; y: number; z: number }) =>
  new Vector3(v.x, v.z, -v.y).applyQuaternion(fromEquator);

/** Where a planet really is, in astronomical units. */
export const trueSpot = (body: Body, time: Date) => convert(HelioVector(body, time));

const squeezed = (v: Vector3) => v.clone().setLength(squeeze(v.length()));
export const spot = (body: Body, time: Date) => squeezed(trueSpot(body, time));
export const moonDirection = (time: Date) => convert(GeoMoon(time)).normalize();

export const orbit = (world: World, time: Date, steps = 256) =>
  Array.from({ length: steps + 1 }, (_, i) =>
    spot(world.body, new Date(time.getTime() + ((i / steps) * world.days * 86_400_000))));

/** Turns Earth so the right side faces the Sun at this moment. */
export const earthTurn = (time: Date) =>
  fromEquator.clone().multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), SiderealTime(time) * 15 * RAD));

/** Turns a planet to its real tilt, and to the side it is showing at this moment. */
export function planetTurn(body: Body, time: Date): Quaternion {
  const axis = RotationAxis(body, time);
  const [ra, spin] = [axis.ra * 15 * RAD, axis.spin * RAD];
  const north = convert(axis.north).normalize();
  // Spin is counted from where the planet's equator rises through Earth's.
  const rising = convert({ x: -Math.sin(ra), y: Math.cos(ra), z: 0 });
  const zero = rising.applyAxisAngle(north, spin).normalize();
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(zero, north, zero.clone().cross(north)));
}

/** A point on a planet's surface, before the planet is turned. */
export const onSurface = (lng: number, lat: number) =>
  new Vector3(Math.cos(lat * RAD) * Math.cos(lng * RAD), Math.sin(lat * RAD), -Math.cos(lat * RAD) * Math.sin(lng * RAD));

/** The direction from Earth's center out through a point on its surface. */
export const above = (lng: number, lat: number, time: Date) =>
  onSurface(lng, lat).applyQuaternion(earthTurn(time));

/** The Sun's north pole, which leans 7.25° from the planets' plane. */
const SUN_NORTH = (() => {
  const [node, lean] = [75.77 * RAD, 7.25 * RAD];
  return new Vector3(Math.sin(node) * Math.sin(lean), Math.cos(lean), Math.cos(node) * Math.sin(lean)).normalize();
})();

/** NASA gives directions as longitude and latitude on the Sun, with 0° longitude facing Earth. */
export function eruptionDirection(e: Eruption): Vector3 {
  const earth = trueSpot(Body.Earth, new Date(e.tenth_au_at));
  const x = earth.sub(SUN_NORTH.clone().multiplyScalar(earth.dot(SUN_NORTH))).normalize();
  const west = SUN_NORTH.clone().cross(x);
  const [lng, lat] = [e.longitude * RAD, e.latitude * RAD];
  return x.multiplyScalar(Math.cos(lng) * Math.cos(lat))
    .addScaledVector(west, Math.sin(lng) * Math.cos(lat))
    .addScaledVector(SUN_NORTH, Math.sin(lat)).normalize();
}

/**
 * How far the front of an eruption has got, in AU. This is an estimate: nothing measures it
 * on the way. If NASA predicts an arrival, the trip is timed to match; otherwise it keeps
 * the speed it was measured at near the Sun.
 */
export function eruptionDistance(e: Eruption, time: number): number {
  const [left, tenth] = [Date.parse(e.left_sun), Date.parse(e.tenth_au_at)];
  if (time < tenth) return Math.max(0, (0.1 * (time - left)) / Math.max(1, tenth - left));
  if (e.arrives) {
    const arrives = Date.parse(e.arrives);
    const earth = trueSpot(Body.Earth, new Date(arrives)).length();
    return 0.1 + ((earth - 0.1) * (time - tenth)) / Math.max(1, arrives - tenth);
  }
  return 0.1 + (e.speed * (time - tenth)) / 1000 / AU_KM;
}

export const facing = (direction: Vector3) =>
  new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), direction);
