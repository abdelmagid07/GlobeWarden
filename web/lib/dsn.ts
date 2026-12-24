import { Body } from "astronomy-engine";
import { Vector3 } from "three";
import { moonDirection, spot, squeeze, trueSpot, WORLDS } from "./solar";

export type Contact = {
  id: number; code: string; name: string; sending: boolean; receiving: boolean; rate: number;
  dishes: { station: string; dish: string }[];
  from_earth: [number, number, number] | null; // AU, on axes set by Earth's orbit
};
export type Signals = { at: string | null; contacts: Contact[] };

export const SIGNALS = "signals";
export const craftTarget = (c: Contact) => `craft:${c.code}`;
export const isSignals = (target: string | null) => target === SIGNALS || !!target?.startsWith("craft:");

/** The feed is a few seconds old when it works. After this, "now" would be a lie. */
export const isLive = (signals: Signals | null, now: number) => !!signals?.at && now - Date.parse(signals.at) < 600_000;

const BIG = new Set(["DSS14", "DSS43", "DSS63"]);
export const dishSize = (dish: string) => (BIG.has(dish) ? "70 m" : "34 m");

// NASA's list uses long names, or codes. These are the ones seen most.
const KNOWN: Record<string, [string, string]> = {
  VGR1: ["Voyager 1", "Launched in 1977. The most distant thing people have ever made."],
  VGR2: ["Voyager 2", "Launched in 1977. The only spacecraft to have visited Uranus and Neptune."],
  NHPC: ["New Horizons", "Flew past Pluto in 2015 and kept going."],
  JNO: ["Juno", "Has been orbiting Jupiter since 2016."],
  JWST: ["James Webb", "The space telescope that sees in infrared."],
  RST: ["Roman Space Telescope", "Surveys wide areas of the sky for dark energy and planets around other stars."],
  LUCY: ["Lucy", "On a tour of the Trojan asteroids, which share Jupiter’s orbit."],
  PSYC: ["Psyche", "On its way to an asteroid rich in metal."],
  EURC: ["Europa Clipper", "On its way to Jupiter’s icy moon Europa."],
  M20: ["Perseverance", "A rover on Mars, collecting rock samples in Jezero Crater."],
  MSL: ["Curiosity", "A rover climbing Mount Sharp on Mars."],
  MRO: ["Mars Reconnaissance Orbiter", "Photographs Mars from orbit, and relays data from the rovers."],
  MVN: ["MAVEN", "Sent to study Mars’s upper atmosphere."],
  M01O: ["Mars Odyssey", "Has been orbiting Mars since 2001."],
  M01S: ["Mars Odyssey", "Has been orbiting Mars since 2001."],
  MEX: ["Mars Express", "Europe’s first Mars orbiter, there since 2003."],
  TGO: ["Trace Gas Orbiter", "A European and Russian orbiter that studies Mars’s air."],
  EMM: ["Hope", "The United Arab Emirates’ Mars orbiter, which studies its weather."],
  SPP: ["Parker Solar Probe", "Flies closer to the Sun than anything before it."],
  SOLO: ["Solar Orbiter", "Studies the Sun up close, including its poles."],
  STA: ["STEREO-A", "Watches the Sun from a different angle than Earth."],
  SOHO: ["SOHO", "Has watched the Sun since 1996. Its images are used to spot eruptions heading for Earth."],
  ACE: ["ACE", "Measures the solar wind about 1.5 million km before it reaches Earth."],
  DSCO: ["DSCOVR", "Measures the solar wind before it reaches Earth."],
  WIND: ["Wind", "Has measured the solar wind since 1994."],
  IMAP: ["IMAP", "Maps the edge of the bubble the Sun blows in space, and measures the solar wind."],
  BEPI: ["BepiColombo", "A European and Japanese mission to Mercury."],
  JUIC: ["JUICE", "Europe’s mission to Jupiter’s icy moons."],
  ORX: ["OSIRIS-APEX", "Brought samples of asteroid Bennu home in 2023, then set off for asteroid Apophis."],
  HYB2: ["Hayabusa2", "Brought samples of asteroid Ryugu home in 2020, then set off for another asteroid."],
  LRO: ["Lunar Reconnaissance Orbiter", "Has mapped the Moon from orbit since 2009."],
  KPLO: ["Danuri", "South Korea’s first Moon orbiter."],
  CAPS: ["CAPSTONE", "A small spacecraft testing an unusual orbit around the Moon."],
  EUCL: ["Euclid", "A European telescope mapping galaxies to study dark matter."],
  TESS: ["TESS", "Looks for planets around nearby stars."],
  CHDR: ["Chandra", "A space telescope that sees X-rays."],
  HERA: ["Hera", "A European mission to the asteroid NASA’s DART spacecraft hit on purpose."],
};
export const craftName = (c: Contact) => KNOWN[c.code]?.[0] ?? c.name;
export const craftAbout = (c: Contact) => KNOWN[c.code]?.[1] ?? null;

const vector = (c: Contact) => new Vector3(c.from_earth![0], c.from_earth![2], -c.from_earth![1]);
export const distance = (c: Contact) => (c.from_earth ? Math.hypot(...c.from_earth) : null);

/** The world a spacecraft is at, or near enough that the squeezed view can't tell them apart. */
export function host(c: Contact, time: Date): string | null {
  if (!c.from_earth) return null;
  const v = vector(c);
  if (v.length() < 0.0035 && v.angleTo(moonDirection(time)) < 0.2) return "Moon";
  if (v.length() < 0.03) return "Earth";
  const at = trueSpot(Body.Earth, time).add(v);
  return WORLDS.find((w) => w.name !== "Earth" && trueSpot(w.body, time).distanceTo(at) < 0.08)?.name ?? null;
}

/** Where to draw a spacecraft. Beside its world if it has one, since worlds are drawn oversized. */
export function craftSpot(c: Contact, time: Date): Vector3 {
  const [v, home, near] = [vector(c), spot(Body.Earth, time), host(c, time)];
  if (near === "Earth" || near === "Moon") {
    return home.addScaledVector(v.clone().normalize(), near === "Moon" ? 0.95 : 0.6 + 60 * v.length());
  }
  const at = trueSpot(Body.Earth, time).add(v);
  const world = WORLDS.find((w) => w.name === near);
  if (!world) return at.setLength(squeeze(at.length()));
  const out = at.sub(trueSpot(world.body, time));
  if (out.length() < 1e-4) out.copy(v).negate(); // on the surface or in low orbit: use the side facing Earth
  return spot(world.body, time).addScaledVector(out.normalize(), world.radius * 1.5);
}
