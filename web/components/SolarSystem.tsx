"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { craftName, craftSpot, craftTarget, host, isSignals, SIGNALS, type Contact } from "@/lib/dsn";
import type { Eruption } from "@/lib/hazards";
import type { Rover } from "@/lib/mars";
import { moonSpot, onMoon, SATELLITES, SITES, siteFor, siteTarget, squeezeMoon, type SaturnMoons } from "@/lib/moons";
import { Body } from "astronomy-engine";
import {
  above, earthTurn, eruptionDirection, eruptionDistance, facing, fromEquator, moonDirection,
  onSurface, orbit, planetTurn, spot, squeeze, WORLDS,
} from "@/lib/solar";
import { STORM } from "@/lib/replay";

export type EarthView = { lng: number; lat: number; pixels: number };
type Props = {
  eruptions: Eruption[];
  rovers: Rover[];
  contacts: Contact[];                // spacecraft with a live signal, while someone is looking at them
  saturn: SaturnMoons | null;
  target: string | null;              // a planet's or rover's name, an eruption's id, or null for the overview
  leaving: boolean;                   // true while flying back to Earth
  earthView: () => EarthView;         // how the globe is showing Earth, so the two views line up
  clock: { current: number };         // the moment being shown
  onSelect: (target: string | null) => void;
  onZoomIn: () => void;               // the visitor zoomed in on Earth, so take them there
  onEarth: () => void;                // the camera has arrived back at Earth
};

const FOV = 40;
const SIDE = 360;
const SUN_RADIUS = 1.25;
const TOWARD_EARTH = "#ffc98a";
const ELSEWHERE = "#8d7f8c";

const SHELL_VERTEX = `varying vec3 vNormal2; varying vec3 vView; varying vec3 vSpot;
void main() {
  vSpot = position; vec4 p = modelViewMatrix * vec4(position, 1.0);
  vNormal2 = normalize(normalMatrix * normal); vView = normalize(-p.xyz);
  gl_Position = projectionMatrix * p;
}`;
// A thin glowing front: brightest edge-on, as real eruptions look, with uneven wisps.
const SHELL_FRAGMENT = `uniform vec3 color; uniform float strength, edge, outer; varying vec3 vNormal2; varying vec3 vView; varying vec3 vSpot;
float hash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float noise(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
void main() {
  vec3 d = normalize(vSpot);
  float wisps = 0.25 + 1.1 * noise(d * 6.0) * (0.4 + 0.9 * noise(d * 19.0 + 7.0));
  // Only the leading surface gets a bright rim; the ones behind it just add depth.
  float rim = outer * pow(1.0 - abs(dot(normalize(vNormal2), normalize(vView))), 2.6);
  float fade = smoothstep(edge, mix(edge, 1.0, 0.7), d.y);
  gl_FragColor = vec4(color * strength * wisps * (0.1 + 0.62 * rim) * fade, 1.0);
}`;
const STAR_VERTEX = `attribute vec4 star; uniform float ratio; varying vec4 tint;
void main() {
  float bright = clamp((6.2 - star.x) / 6.0, 0.0, 1.3);
  vec3 hue = star.y < 0.4 ? mix(vec3(0.66,0.77,1.0), vec3(1.0), clamp((star.y + 0.3) / 0.7, 0.0, 1.0))
                          : mix(vec3(1.0), vec3(1.0,0.72,0.45), clamp((star.y - 0.4) / 1.3, 0.0, 1.0));
  tint = vec4(hue, 0.42 + 0.9 * bright); gl_PointSize = ratio * (2.0 + 4.6 * bright * bright);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const STAR_FRAGMENT = `varying vec4 tint;
void main() { float r = length(gl_PointCoord - 0.5) * 2.0; gl_FragColor = vec4(tint.rgb * tint.a * exp(-3.5 * r * r), 1.0); }`;

type Cloud = { eruption: Eruption; group: THREE.Group; shells: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[]; direction: THREE.Vector3 };

export default function SolarSystem(props: Props) {
  const box = useRef<HTMLDivElement>(null);
  const live = useRef(props);
  useEffect(() => { live.current = props; });
  const [failed, setFailed] = useState(false);
  const { leaving, onEarth } = props;
  // Without 3D there is no flight back to wait for.
  useEffect(() => { if (failed && leaving) onEarth(); }, [failed, leaving, onEarth]);

  useEffect(() => {
    const el = box.current!;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch {
      setFailed(true); // the text beside it still tells the story
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    el.append(renderer.domElement);
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(FOV, 1, 0.01, 4000);
    const controls = new OrbitControls(camera, renderer.domElement);
    Object.assign(controls, { enableDamping: true, dampingFactor: 0.07, enablePan: false, minDistance: 0.6, maxDistance: 320, rotateSpeed: 0.6 });
    const light = new THREE.PointLight("#fff6e8", 3.4, 0, 0);
    scene.add(light, new THREE.AmbientLight("#8ea2c8", 0.09));

    const loader = new THREE.TextureLoader();
    const texture = (name: string) => {
      const t = loader.load(`/sky/${name}.webp`);
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 4;
      return t;
    };

    // The same real sky as behind the globe.
    const skyMap = texture("milky-way");
    skyMap.wrapS = THREE.RepeatWrapping;
    skyMap.repeat.x = -1;
    skyMap.offset.x = 1;
    const sky = new THREE.Group();
    sky.quaternion.copy(fromEquator);
    sky.add(new THREE.Mesh(new THREE.SphereGeometry(2000, 48, 32),
      new THREE.MeshBasicMaterial({ map: skyMap, side: THREE.BackSide, depthWrite: false, color: "#969696" })));
    scene.add(sky);
    let closed = false;
    fetch("/sky/stars.json").then((r) => r.json()).then((flat: number[]) => {
      if (closed) return;
      const n = flat.length / 4;
      const [at, star] = [new Float32Array(n * 3), new Float32Array(n * 4)];
      for (let i = 0; i < n; i++) {
        const [ra, dec] = [flat[i * 4] * Math.PI / 180, flat[i * 4 + 1] * Math.PI / 180];
        at.set([1900 * Math.cos(dec) * Math.cos(ra), 1900 * Math.sin(dec), -1900 * Math.cos(dec) * Math.sin(ra)], i * 3);
        star.set([flat[i * 4 + 2], flat[i * 4 + 3], 0, 0], i * 4);
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(at, 3));
      geometry.setAttribute("star", new THREE.BufferAttribute(star, 4));
      sky.add(new THREE.Points(geometry, new THREE.ShaderMaterial({ vertexShader: STAR_VERTEX, fragmentShader: STAR_FRAGMENT,
        uniforms: { ratio: { value: renderer.getPixelRatio() } }, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })));
    }).catch((e) => console.warn("The stars didn’t load", e));

    // The Sun, with a soft glow.
    const sun = new THREE.Mesh(new THREE.SphereGeometry(SUN_RADIUS, 64, 48), new THREE.MeshBasicMaterial({ map: texture("sun"), color: "#fff2dd" }));
    const glowCanvas = document.createElement("canvas");
    glowCanvas.width = glowCanvas.height = 256;
    const paint = glowCanvas.getContext("2d")!;
    const fade = paint.createRadialGradient(128, 128, 20, 128, 128, 128);
    for (const [stop, c] of [[0, "rgba(255,214,150,.95)"], [0.16, "rgba(255,170,85,.5)"], [0.4, "rgba(255,130,50,.13)"], [1, "rgba(0,0,0,0)"]] as const) fade.addColorStop(stop, c);
    paint.fillStyle = fade;
    paint.fillRect(0, 0, 256, 256);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(glowCanvas), blending: THREE.AdditiveBlending, depthWrite: false }));
    glow.scale.setScalar(SUN_RADIUS * 8);
    scene.add(sun, glow);

    const start = new Date(live.current.clock.current);
    const planets = WORLDS.map((world) => {
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(world.radius, 64, 48),
        new THREE.MeshStandardMaterial({ map: texture(world.texture), roughness: 1, metalness: 0 }));
      mesh.name = world.name;
      if (world.name === "Earth") mesh.material.color.setScalar(1.8); // dark oceans need help beside the bright planets
      scene.add(mesh);
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(orbit(world, start)),
        new THREE.LineBasicMaterial({ color: "#9fb4d0", transparent: true, opacity: world.name === "Earth" ? 0.42 : 0.2, depthWrite: false }));
      scene.add(line);
      if (world.name === "Saturn") {
        const geometry = new THREE.RingGeometry(world.radius * 1.24, world.radius * 2.27, 96, 1);
        const [p, uv] = [geometry.attributes.position, geometry.attributes.uv];
        for (let i = 0; i < p.count; i++) uv.setXY(i, (Math.hypot(p.getX(i), p.getY(i)) / world.radius - 1.24) / 1.03, 0.5);
        const ring = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ map: texture("saturn-ring"), side: THREE.DoubleSide, transparent: true, color: "#cfc4b0", depthWrite: false }));
        ring.rotation.x = -Math.PI / 2;
        mesh.add(ring);
        ring.name = "ring";
      }
      return { world, mesh, line };
    });
    const earth = planets.find((p) => p.world.name === "Earth")!.mesh;
    const mars = planets.find((p) => p.world.name === "Mars")!.mesh;
    const moon = new THREE.Mesh(new THREE.SphereGeometry(0.09, 160, 96), new THREE.MeshStandardMaterial({ map: texture("moon"), roughness: 1 }));
    scene.add(moon);

    // Eruptions: a few nested pieces of a sphere, fainter toward the back.
    let clouds: Cloud[] = [];
    let drawn: Eruption[] | null = null;
    const buildClouds = (eruptions: Eruption[]) => {
      drawn = eruptions;
      for (const c of clouds) {
        scene.remove(c.group);
        c.shells[0].geometry.dispose();
        c.shells.forEach((s) => s.material.dispose());
      }
      clouds = eruptions.map((eruption) => {
        const direction = eruptionDirection(eruption);
        const half = Math.min(80, eruption.half_angle) * Math.PI / 180;
        const geometry = new THREE.SphereGeometry(1, 72, 28, 0, Math.PI * 2, 0, half);
        const group = new THREE.Group();
        group.quaternion.copy(facing(direction));
        const shells = [1, 0.965, 0.925, 0.88, 0.83].map((size, i) => {
          const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
            vertexShader: SHELL_VERTEX, fragmentShader: SHELL_FRAGMENT, side: THREE.DoubleSide,
            blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
            uniforms: { color: { value: new THREE.Color(eruption.arrives ? TOWARD_EARTH : ELSEWHERE) }, strength: { value: 0 }, edge: { value: Math.cos(half) }, outer: { value: i === 0 ? 1 : 0 } } }));
          mesh.scale.setScalar(size);
          mesh.userData.share = 0.8 ** i;
          group.add(mesh);
          return mesh;
        });
        scene.add(group);
        return { eruption, group, shells, direction };
      });
    };

    // Names are real buttons, so they work with a keyboard as well as a click.
    const names = document.createElement("div");
    names.className = "world-names";
    el.append(names);
    const tag = (text: string, target: string) => {
      const button = document.createElement("button");
      button.textContent = text;
      button.onclick = () => live.current.onSelect(target);
      names.append(button);
      return button;
    };
    // Rovers, as dots on Mars that carry their names once you are close.
    let roverDots: { rover: Rover; dot: THREE.Mesh; button: HTMLButtonElement }[] = [];
    let placed: Rover[] | null = null;
    let target: string | null | undefined;
    const atMars = () => target === "Mars" || roverDots.some((r) => r.rover.name === target);
    const placeRovers = (rovers: Rover[]) => {
      placed = rovers;
      for (const r of roverDots) { mars.remove(r.dot); r.dot.geometry.dispose(); (r.dot.material as THREE.Material).dispose(); r.button.remove(); }
      roverDots = rovers.map((rover) => {
        const dot = new THREE.Mesh(new THREE.SphereGeometry(0.0032, 12, 8), new THREE.MeshBasicMaterial({ color: "#ffffff" }));
        dot.position.copy(onSurface(rover.lon, rover.lat)).multiplyScalar(0.2405);
        mars.add(dot);
        return { rover, dot, button: tag(rover.name, rover.name) };
      });
    };
    // Spacecraft in contact with Earth, each with a line and signals moving along it.
    type Craft = { contact: Contact; at: THREE.Vector3; host: string | null; dot: THREE.Mesh; line: THREE.Line; pulses: { mesh: THREE.Mesh; home: boolean; phase: number }[]; button: HTMLButtonElement };
    const bead = new THREE.SphereGeometry(0.0032, 12, 8);
    const [white, inbound, outbound] = ["#ffffff", "#8fd0ff", "#ffc98a"].map((color) => new THREE.MeshBasicMaterial({ color }));
    let crafts: Craft[] = [];
    let heard: Contact[] | null = null;
    const placeCrafts = (contacts: Contact[]) => {
      heard = contacts;
      for (const c of crafts) { scene.remove(c.dot, c.line, ...c.pulses.map((p) => p.mesh)); c.line.geometry.dispose(); (c.line.material as THREE.Material).dispose(); c.button.remove(); }
      crafts = contacts.filter((c) => c.from_earth).map((contact) => {
        const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
          new THREE.LineBasicMaterial({ color: "#b9d4ee", transparent: true, opacity: 0.35, depthWrite: false }));
        line.frustumCulled = false;
        const pulses = (calm ? [] : [0, 1, 2]).flatMap((i) => [true, false].filter((home) => (home ? contact.receiving : contact.sending))
          .map((home) => ({ mesh: new THREE.Mesh(bead, home ? inbound : outbound), home, phase: i / 3 + (home ? 0 : 1 / 6) })));
        const dot = new THREE.Mesh(bead, white);
        scene.add(dot, line, ...pulses.map((p) => p.mesh));
        return { contact, at: craftSpot(contact, time()), host: host(contact, time()), dot, line, pulses, button: tag(craftName(contact), craftTarget(contact)) };
      });
    };
    const moveSignals = (now: number) => {
      for (const c of crafts) {
        c.at.copy(craftSpot(c.contact, time()));
        c.dot.position.copy(c.at);
        const ends = c.line.geometry.attributes.position as THREE.BufferAttribute;
        ends.setXYZ(0, earth.position.x, earth.position.y, earth.position.z);
        ends.setXYZ(1, c.at.x, c.at.y, c.at.z);
        ends.needsUpdate = true;
        const chosen = live.current.target === craftTarget(c.contact);
        (c.line.material as THREE.LineBasicMaterial).opacity = chosen ? 0.75 : live.current.target === SIGNALS ? 0.4 : 0.12;
        for (const p of c.pulses) {
          const along = (now / 5200 + p.phase) % 1;
          p.mesh.position.lerpVectors(earth.position, c.at, p.home ? 1 - along : along);
          p.mesh.scale.setScalar(camera.position.distanceTo(p.mesh.position) * 0.62);
          p.mesh.visible = chosen || live.current.target === SIGNALS;
        }
        c.dot.scale.setScalar(camera.position.distanceTo(c.at) * 0.9);
      }
    };
    // Worlds get a sharper map, and a little light on the night side, once someone goes there.
    const sharpened = new Set<string>();
    const sharpen = (file: string, skin: THREE.MeshStandardMaterial | THREE.MeshBasicMaterial, night?: string) => {
      if (sharpened.has(file)) return;
      sharpened.add(file);
      loader.load(`/sky/${file}.webp`, (t) => {
        if (closed) return t.dispose();
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = 8;
        skin.map?.dispose();
        skin.map = t;
        if (night && "emissive" in skin) { skin.emissiveMap = t; skin.emissive.set(night); }
        skin.needsUpdate = true;
      }, undefined, () => sharpened.delete(file)); // try again on the next visit
    };
    const visited = (name: string | null) => {
      const skin = (world: string) => planets.find((p) => p.world.name === world)!.mesh.material;
      if (atMars()) sharpen("mars-close", mars.material, "#8d8a90");
      if (name === "Jupiter") sharpen("jupiter-close", skin("Jupiter"), "#161514");
      if (name === "Saturn") {
        sharpen("saturn-close", skin("Saturn"), "#161514");
        sharpen("saturn-ring-close", (planets.find((p) => p.world.name === "Saturn")!.mesh.getObjectByName("ring") as THREE.Mesh).material as THREE.MeshBasicMaterial);
      }
      if (onMoon(name)) sharpen("moon-close", moon.material, "#1d1e22");
    };
    // Places people and machines have landed on the Moon.
    const sites = SITES.map((site) => {
      const dot = new THREE.Mesh(bead, white);
      dot.position.copy(onSurface(site.lon, site.lat)).multiplyScalar(0.0903);
      moon.add(dot);
      return { site, dot, button: tag(site.name, siteTarget(site)) };
    });
    const moonTag = tag("Moon", "Moon");
    // Moons of Jupiter and Saturn, with their paths around the planet's equator.
    const satellites = SATELLITES.map((info) => {
      const planet = planets.find((p) => p.world.name === info.host)!;
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(planet.world.radius * 0.042 * info.size, 24, 16), new THREE.MeshStandardMaterial({ color: info.color, roughness: 1 }));
      const far = squeezeMoon(info.km / (info.host === "Jupiter" ? 71_492 : 60_268)) * planet.world.radius;
      const path = new THREE.Line(new THREE.BufferGeometry().setFromPoints(Array.from({ length: 129 }, (_, i) =>
        new THREE.Vector3(Math.cos((i / 64) * Math.PI) * far, 0, Math.sin((i / 64) * Math.PI) * far))),
        new THREE.LineBasicMaterial({ color: "#9fb4d0", transparent: true, opacity: 0.22, depthWrite: false }));
      scene.add(mesh, path);
      const name = document.createElement("span");
      name.textContent = info.name;
      names.append(name);
      return { info, planet, mesh, path, name };
    });
    const moveMoons = () => {
      const p = live.current;
      for (const s of satellites) {
        const at = p.target === s.info.host && !p.leaving ? moonSpot(s.info, time(), p.saturn) : null;
        s.mesh.visible = s.path.visible = !!at;
        s.name.hidden = !at;
        if (!at) continue;
        s.path.position.copy(s.planet.mesh.position);
        s.path.quaternion.copy(s.planet.mesh.quaternion);
        s.mesh.position.copy(s.planet.mesh.position).addScaledVector(at.clone().normalize(), squeezeMoon(at.length()) * s.planet.world.radius);
      }
    };
    const planetTags = planets.map(({ world }) => tag(world.name, world.name));

    const size = { width: 1, height: 1, left: 0, bottom: 0 };
    const resize = () => {
      Object.assign(size, { width: el.clientWidth, height: el.clientHeight });
      size.left = size.width > 760 ? SIDE : 0;
      size.bottom = size.width > 760 ? 40 : 0;
      renderer.setSize(size.width, size.height);
      camera.aspect = size.width / size.height;
      // Shift the picture so its center sits in the space beside the text.
      camera.setViewOffset(size.width, size.height, -size.left / 2, size.bottom / 2, size.width, size.height);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    resize();

    const time = () => new Date(live.current.clock.current);
    const place = () => {
      const now = time();
      for (const { world, mesh } of planets) mesh.position.copy(spot(world.body, now));
      for (const { world, mesh } of planets) if (mesh !== earth) mesh.quaternion.copy(planetTurn(world.body, now));
      earth.quaternion.copy(earthTurn(now));
      moon.position.copy(earth.position).addScaledVector(moonDirection(now), 0.8);
      moon.quaternion.copy(planetTurn(Body.Moon, now));
      for (const c of clouds) {
        const au = eruptionDistance(c.eruption, now.getTime());
        const chosen = live.current.target === c.eruption.id;
        // Fade away past Mars, where an eruption has thinned out and the estimate means little.
        const strength = au < 0.02 ? 0 : Math.max(0, Math.min(1, (1.9 - au) / 0.5));
        c.group.visible = strength > 0;
        // Earth is drawn far larger than life, so in the replay a cloud arrives when it touches the
        // drawn surface. Otherwise it would seem to hit hours before it did.
        const middle = earth.position.length();
        const short = live.current.target === STORM ? (middle - 0.36) / middle : 1;
        c.group.scale.setScalar(Math.max(0.01, squeeze(au) * short));
        for (const s of c.shells) s.material.uniforms.strength.value = strength * s.userData.share * (chosen ? 1.5 : c.eruption.arrives ? 1.1 : 0.5) * (atMars() ? 0.3 : isSignals(live.current.target) ? 0.35 : live.current.target === STORM ? 0.42 : 1); // nine at once would add up to a white-out
      }
    };

    /** Where the camera sits so Earth looks just as it does on the globe. */
    const besideEarth = () => {
      const view = live.current.earthView();
      const angle = Math.atan((view.pixels / (size.height / 2)) * Math.tan((FOV / 2) * Math.PI / 180));
      return earth.position.clone().addScaledVector(above(view.lng, view.lat, time()), 0.34 / Math.sin(angle));
    };
    const north = new THREE.Vector3(0, 1, 0).applyQuaternion(fromEquator);
    const up = new THREE.Vector3(0, 1, 0);

    type Shot = { from: THREE.Vector3; look: THREE.Vector3; up: THREE.Vector3 };
    const shotFor = (target: string | null): Shot => {
      const rover = roverDots.find((r) => r.rover.name === target);
      if (rover || (target === "Mars" && roverDots.length)) {
        // Above the rover, or between the two so both can be seen.
        const over = new THREE.Vector3();
        for (const r of rover ? [rover] : roverDots) over.add(r.dot.position.clone().normalize());
        over.normalize().applyQuaternion(mars.quaternion);
        const top = new THREE.Vector3(0, 1, 0).applyQuaternion(mars.quaternion);
        return { look: mars.position.clone(), up: top, from: mars.position.clone().addScaledVector(over, rover ? 0.62 : 1.2) };
      }
      if (onMoon(target)) {
        // From Earth's side, to show the face we see, or straight above a landing site.
        const site = sites.find((s) => s.site === siteFor(target));
        const over = site ? site.dot.position.clone().normalize().applyQuaternion(moon.quaternion) : earth.position.clone().sub(moon.position).normalize();
        return { look: moon.position.clone(), up: new THREE.Vector3(0, 1, 0).applyQuaternion(moon.quaternion), from: moon.position.clone().addScaledVector(over, site ? 0.27 : 0.37) };
      }
      const world = planets.find((p) => p.world.name === target);
      const sunward = (at: THREE.Vector3) => at.clone().negate().normalize();
      const across = (at: THREE.Vector3) => up.clone().cross(at).normalize();
      if (world) {
        const at = world.mesh.position;
        const r = world.world.radius * (target === "Saturn" ? 10 : target === "Jupiter" ? 11 : 6) // room for their moons
          * (size.width < 760 && (target === "Saturn" || target === "Jupiter") ? 1.75 : 1);
        // From the sunlit side, a little around and above, so the shadow line shows.
        return { look: at.clone(), up, from: at.clone().addScaledVector(sunward(at), r * 0.72).addScaledVector(across(at), r * 0.6).addScaledVector(up, r * 0.28) };
      }
      const tall = size.width - size.left < size.height;
      const craft = crafts.find((c) => craftTarget(c.contact) === target);
      if (craft) {
        // Side on to the signal's path, with both ends in view.
        const path = craft.at.clone().sub(earth.position);
        const back = Math.max(2.6, path.length() * (tall ? 2.5 : 1.35));
        const side = up.clone().cross(path).normalize();
        return { look: earth.position.clone().addScaledVector(path, 0.5), up, from: earth.position.clone().addScaledVector(path, 0.5).addScaledVector(side, back * 0.88).addScaledVector(up, back * 0.47) };
      }
      const cloud = clouds.find((c) => c.eruption.id === target);
      if (cloud || target === STORM) {
        // Side on, so the gap left between the eruption and Earth is easy to see.
        const middle = earth.position.clone().multiplyScalar(0.52);
        const side = across(earth.position).multiplyScalar(!cloud || cloud.direction.dot(across(earth.position)) > 0 ? 1 : -1);
        return { look: middle, up, from: middle.clone().addScaledVector(side, tall ? 27 : 15).addScaledVector(up, tall ? 16 : 9) };
      }
      const middle = earth.position.clone().multiplyScalar(0.3);
      const back = target === SIGNALS ? 1.9 : 1; // far enough to take in the outer planets
      return { look: middle, up, from: middle.clone().addScaledVector(across(earth.position), (tall ? 44 : 27) * back).addScaledVector(up, (tall ? 30 : 17) * back) };
    };

    let flight: { a: Shot; b: Shot; began: number; lasts: number; done?: () => void } | null = null;
    const fly = (b: Shot, lasts: number, done?: () => void) => {
      flight = { a: { from: camera.position.clone(), look: controls.target.clone(), up: camera.up.clone() }, b, began: performance.now(), lasts: calm ? 1 : lasts, done };
      controls.enabled = false;
    };
    const step = (now: number) => {
      if (!flight) return;
      const f = flight;
      const t = Math.min(1, (now - f.began) / f.lasts);
      const ease = t * t * t * (t * (6 * t - 15) + 10);
      // Distance changes by a steady proportion, so leaving a small planet feels as smooth as arriving.
      const [a, b] = [f.a.from.clone().sub(f.a.look), f.b.from.clone().sub(f.b.look)];
      const distance = a.length() * (b.length() / a.length()) ** ease;
      const turn = new THREE.Quaternion().slerp(new THREE.Quaternion().setFromUnitVectors(a.clone().normalize(), b.clone().normalize()), ease);
      // The look-at point follows how far the camera has pulled back.
      const span = b.length() - a.length();
      const moved = Math.abs(span) < 0.5 ? ease : (distance - a.length()) / span;
      controls.target.lerpVectors(f.a.look, f.b.look, moved);
      camera.position.copy(a.normalize().applyQuaternion(turn).multiplyScalar(distance)).add(controls.target);
      camera.up.copy(f.a.up).lerp(f.b.up, ease).normalize();
      camera.lookAt(controls.target);
      if (t === 1) { flight = null; controls.enabled = !f.done; f.done?.(); }
    };

    place();
    camera.position.copy(besideEarth());
    camera.up.copy(north);
    controls.target.copy(earth.position);
    camera.lookAt(controls.target);

    let leaving = false;
    const pointer = new THREE.Vector2();
    const ray = new THREE.Raycaster();
    let pressed = { x: 0, y: 0 };
    const pick = (e: PointerEvent) => {
      const r = renderer.domElement.getBoundingClientRect();
      pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2);
      ray.setFromCamera(pointer, camera);
      const planet = ray.intersectObjects([moon, ...planets.map((p) => p.mesh)], false)[0];
      if (planet) return planet.object.name || "Moon";
      const cloud = ray.intersectObjects(clouds.filter((c) => c.eruption.arrives && c.group.visible).map((c) => c.shells[0]), false)[0];
      return cloud ? clouds.find((c) => c.shells[0] === cloud.object)!.eruption.id : null;
    };
    const down = (e: PointerEvent) => { pressed = { x: e.clientX, y: e.clientY }; };
    const release = (e: PointerEvent) => {
      if (flight || Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) > 5) return;
      const hit = pick(e);
      if (hit) live.current.onSelect(hit);
    };
    const hover = (e: PointerEvent) => { if (!e.buttons) renderer.domElement.style.cursor = pick(e) ? "pointer" : ""; };
    renderer.domElement.addEventListener("pointerdown", down);
    renderer.domElement.addEventListener("pointerup", release);
    renderer.domElement.addEventListener("pointermove", hover);

    const at = new THREE.Vector3();
    const label = (button: HTMLElement, position: THREE.Vector3, radius: number, hide: boolean, down = 0) => {
      at.copy(position).project(camera);
      const [x, y] = [(at.x + 1) / 2 * size.width, (1 - at.y) / 2 * size.height];
      const pixels = (radius / camera.position.distanceTo(position)) * size.height / 2 / Math.tan((FOV / 2) * Math.PI / 180);
      button.hidden = hide || at.z > 1 || x < size.left || x > size.width - 40 || y < 0 || y > size.height - 20;
      if (!button.hidden) button.style.transform = `translate(${Math.round(x + pixels + 6)}px, ${Math.round(y - 9 + down)}px)`;
    };

    // While time is played ahead, travel along with the world being visited.
    const visiting = () => (onMoon(target ?? null) ? moon : atMars() ? mars : planets.find((q) => q.world.name === target)?.mesh)?.position;
    renderer.setAnimationLoop((now) => {
      const p = live.current;
      if (p.eruptions !== drawn) buildClouds(p.eruptions);
      if (p.rovers !== placed) placeRovers(p.rovers);
      const before = visiting()?.clone();
      place();
      if (before) {
        const moved = visiting()!.clone().sub(before);
        if (flight) { flight.b.from.add(moved); flight.b.look.add(moved); }
        else { camera.position.add(moved); controls.target.add(moved); }
      }
      if (p.contacts !== heard) placeCrafts(p.contacts);
      moveSignals(now);
      moveMoons();
      if (p.leaving && !leaving) {
        leaving = true;
        fly({ from: besideEarth(), look: earth.position.clone(), up: north }, 2200, () => live.current.onEarth());
      } else if (!p.leaving && p.target !== target) {
        // An eruption can be asked for before its data has arrived: wait for it.
        const known = p.target === null || WORLDS.some((w) => w.name === p.target) || clouds.some((c) => c.eruption.id === p.target)
          || roverDots.some((r) => r.rover.name === p.target) || p.target === SIGNALS || p.target === STORM || onMoon(p.target) || crafts.some((c) => craftTarget(c.contact) === p.target);
        if (known) {
          fly(shotFor(p.target), target === undefined ? 3400 : 2000);
          target = p.target;
          const world = WORLDS.find((w) => w.name === target);
          controls.minDistance = atMars() ? 0.42 : onMoon(target) ? 0.16 : world ? world.radius * 3 : target?.startsWith("craft:") ? 1.2 : 4; // closer than this, the maps blur
          visited(target);
        }
      }
      step(now);
      if (!flight) {
        controls.update();
        if (target === "Earth" && !p.leaving && camera.position.distanceTo(earth.position) < 1.3) p.onZoomIn();
      }
      sky.position.copy(camera.position);
      if (!calm) sun.rotation.y += 0.0003;
      const near = camera.position.distanceTo(controls.target);
      // A planet's own orbit would run straight through it up close.
      for (const { world, line } of planets) line.visible = p.target !== world.name && !(world.name === "Mars" && atMars());
      planets.forEach(({ world, mesh }, i) =>
        label(planetTags[i], mesh.position, world.radius, p.leaving || p.target === world.name || (atMars() && world.name === "Mars") || ((near < 5 || p.target === "Jupiter" || p.target === "Saturn") && p.target !== null && !isSignals(p.target))
          || (isSignals(p.target) && (world.name === "Mercury" || world.name === "Venus" || (world.name === "Mars" && near > 60)))
          || (near < 60 && world.radius > 0.4 && size.width < 760 && !isSignals(p.target))));
      const besideMoon = camera.position.distanceTo(moon.position);
      label(moonTag, moon.position, 0.09, p.leaving || onMoon(p.target) || isSignals(p.target) || besideMoon > 5);
      for (const { site, dot, button } of sites) {
        const spotNow = dot.getWorldPosition(new THREE.Vector3());
        const seen = onMoon(p.target) && besideMoon < 1 && spotNow.clone().sub(moon.position).dot(camera.position.clone().sub(spotNow)) > 0;
        const chosen = p.target === siteTarget(site);
        dot.visible = seen;
        dot.scale.setScalar(camera.position.distanceTo(spotNow) * (chosen ? 1.1 : 0.8));
        // Small screens only have room for the chosen name. Apollo 12 and 14 landed side by side.
        label(button, spotNow, 0, !seen || p.leaving || (size.width < 760 && !chosen), site.name === "Apollo 12" ? -14 : 0);
        button.setAttribute("aria-current", String(chosen));
      }
      const taken: DOMRect[] = []; // moons often line up, so a name that would cover another is left out
      for (const s of satellites) {
        if (!s.mesh.visible) continue;
        label(s.name, s.mesh.position, s.planet.world.radius * 0.042 * s.info.size, false);
        if (s.name.hidden) continue;
        const box = s.name.getBoundingClientRect();
        if (taken.some((t) => box.left < t.right && box.right > t.left && box.top < t.bottom && box.bottom > t.top)) s.name.hidden = true;
        else taken.push(box);
      }
      for (const c of crafts) {
        const world = c.host && planets.find((q) => q.world.name === (c.host === "Moon" ? "Earth" : c.host));
        // From far out, names at the same world would pile up. The list beside this has them all.
        const alone = !c.host || (size.width > 760 && c.host !== "Earth" && c.host !== "Moon" && crafts.filter((q) => q.host === c.host).length === 1);
        const open = p.target === craftTarget(c.contact) || (p.target === SIGNALS && alone);
        const own = !world || c.host === "Earth" || c.host === "Moon"; // these are drawn far enough out to carry their own name
        label(c.button, own ? c.at : world!.mesh.position, own ? 0 : world!.world.radius, !open, own ? 0 : 16);
        c.button.setAttribute("aria-current", String(p.target === craftTarget(c.contact)));
      }
      for (const { rover, dot, button } of roverDots) {
        const spotNow = dot.getWorldPosition(new THREE.Vector3());
        const outward = spotNow.clone().sub(mars.position);
        // Hidden while Mars is far away, or the rover is round the back.
        const seen = camera.position.distanceTo(mars.position) < 4 && outward.dot(camera.position.clone().sub(spotNow)) > 0;
        dot.visible = seen;
        dot.scale.setScalar(camera.position.distanceTo(spotNow) * 0.8); // the same size on screen at any distance
        label(button, spotNow, 0, !seen || p.leaving);
        button.setAttribute("aria-current", String(p.target === rover.name));
      }
      renderer.render(scene, camera);
    });

    return () => {
      closed = true;
      renderer.setAnimationLoop(null);
      observer.disconnect();
      controls.dispose();
      bead.dispose();
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose();
        for (const material of [m.material].flat()) {
          if (!material) continue;
          (material as THREE.MeshBasicMaterial).map?.dispose();
          material.dispose();
        }
      });
      renderer.dispose();
      renderer.forceContextLoss();
      el.replaceChildren();
    };
  }, []);

  return (
    <>
      <div ref={box} className="solar" role="region" aria-label="The solar system" />
      {failed && <p className="notice">This browser can’t draw the solar system. Try a recent version of Chrome, Edge, Firefox or Safari.</p>}
    </>
  );
}
