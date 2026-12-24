"use client";

import { useEffect, useRef, useState } from "react";
import { SIDE } from "@/lib/earth";
import Logo from "./Logo";

// Starting the globe can freeze a first-time visitor's page for a second, while the browser prepares
// its graphics. So it waits until the name is written and little is moving.
const WRITTEN = 2.4;  // seconds until then
const SEEN = 3.1;     // seconds before Earth may appear, enough to read the name
const PATIENCE = 8;   // and the longest to wait for the globe
const SETTLE = 1.5;   // the longest to wait, once the globe can be seen, for it to draw smoothly
const DAWN = 1.5;     // how long the light takes to cross

const VERTEX = "attribute vec2 corner; void main() { gl_Position = vec4(corner, 0.0, 1.0); }";
// The Sun behind Earth, drawn where the globe will be. p is measured in Earth radii from its middle.
const FRAGMENT = `precision highp float;
uniform vec2 middle; uniform float radius, time, dawn;
const vec2 SUN = vec2(0.7071, 0.7071);
float hash(vec3 p) { p = fract(p * 0.3183 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float noise(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
void main() {
  vec2 p = (gl_FragCoord.xy - middle) / radius;
  float r = length(p);
  vec2 way = p / max(r, 1e-4);
  float facing = dot(way, SUN);
  // Light spreads both ways round the edge from where the Sun is about to appear.
  float reach = 1.0 - 2.3 * smoothstep(0.3, 2.3, time);
  float lit = smoothstep(reach, reach + 0.7, facing);
  float near = 0.22 + 0.78 * pow(0.5 + 0.5 * facing, 2.2);
  float out_ = max(r - 1.0, 0.0);
  float rays = 0.45 + 1.1 * noise(vec3(way * 5.0, r * 0.5 - time * 0.12)) * noise(vec3(way * 17.0, r * 0.8 - time * 0.2));
  float sky = step(1.0, r);
  float corona = sky * lit * near * (1.1 * exp(-out_ * 26.0) + 0.42 * rays * exp(-out_ * 3.6) + 0.10 * exp(-out_ * 1.5));
  // Air glows along the inside of the edge.
  float air = (1.0 - sky) * lit * near * exp((r - 1.0) * 55.0);
  float burst = smoothstep(0.15, 0.9, time) * (0.75 + 0.5 * exp(-pow((time - 1.0) * 2.4, 2.0)));
  float d = length(p - SUN);
  float bead = burst * (exp(-d * 34.0) * 2.2 + exp(-d * 7.0) * 0.55 + exp(-d * 2.6) * 0.16);
  vec3 color = mix(vec3(0.75, 0.2, 0.03), vec3(1.0, 0.66, 0.28), clamp(corona * 1.5, 0.0, 1.0)) * corona * 1.5
    + vec3(1.0, 0.95, 0.85) * pow(corona, 3.0) + vec3(0.35, 0.6, 1.0) * air * 0.9 + vec3(1.0, 0.86, 0.66) * bead;
  color = 1.0 - exp(-1.5 * color);
  color += (hash(vec3(gl_FragCoord.xy, 1.0)) - 0.5) / 128.0; // hides banding in the dark
  // Dawn: the darkness clears from the Sun's side across.
  float front = mix(3.4, -3.4, dawn);
  float dark = 1.0 - smoothstep(front - 0.5, front + 0.5, dot(p, SUN));
  float edge = dark * (1.0 - dark) * 4.0 * smoothstep(0.0, 0.1, dawn) * (1.0 - sky);
  gl_FragColor = vec4(max(color, 0.0) * dark * (1.0 - 0.6 * dawn) + vec3(1.0, 0.55, 0.2) * edge * 0.3, dark);
}`;

/** Draws the eclipse. Returns null where WebGL isn't available; the name still shows over black. */
function createEclipse(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); // one triangle covers it all
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(gl.getAttribLocation(program, "corner"), 2, gl.FLOAT, false, 0, 0);
  const at = (name: string) => gl.getUniformLocation(program, name);
  const [middle, radius, time, dawn] = ["middle", "radius", "time", "dawn"].map(at);
  return {
    draw(x: number, y: number, size: number, seconds: number, light: number) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(middle, x, canvas.height - y);
      gl.uniform1f(radius, size);
      gl.uniform1f(time, seconds);
      gl.uniform1f(dawn, light);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    close: () => gl.getExtension("WEBGL_lose_context")?.loseContext(),
  };
}

type Props = { ready: boolean; onNamed: () => void; onDawn: () => void; onDone: () => void };

/** The page opens on an eclipse. Dawn then uncovers the live globe, while the name flies to its place. */
export default function Opening({ ready, onNamed, onDawn, onDone }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const globe = useRef(ready);
  const [spot, setSpot] = useState<{ x: number; y: number; wide: number } | null>(null);
  const skip = useRef(false);
  useEffect(() => { globe.current = ready; }, [ready]);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { onDawn(); onDone(); return; }
    // Where Globe.tsx puts the globe.
    const [w, h] = [window.innerWidth, window.innerHeight];
    const small = w <= 760;
    const [left, bottom] = small ? [0, 0] : [SIDE, 40];
    const tall = small ? document.querySelector(".stage")!.clientHeight : h;
    const size = 0.4 * Math.min(w - left, tall - bottom);
    const [x, y] = [(w + left) / 2, (tall - bottom) / 2];
    setSpot({ x, y, wide: size * 1.5 });

    // Half the pixels of a sharp screen are plenty for something this soft.
    const ratio = Math.min(1, 1600 / Math.max(w, h));
    canvas.current!.width = w * ratio;
    canvas.current!.height = h * ratio;
    const eclipse = createEclipse(canvas.current!);
    let frame = 0;
    let began = 0;
    let light = 0; // when dawn began, in seconds
    let named = false;
    let hurried = 0; // when someone asked to skip this
    let shown = 0; // when the globe could first be seen
    let before = 0;
    let quick = 0; // frames in a row that came on time
    let landing: Animation | undefined;
    const tick = (now: number) => {
      began ||= now;
      const t = (now - began) / 1000;
      if (skip.current) hurried ||= t;
      if (!named && (skip.current || t > WRITTEN)) { named = true; onNamed(); }
      quick = t - before < 0.045 ? quick + 1 : 0;
      before = t;
      if (globe.current) shown ||= t;
      const calm = shown > 0 && (quick >= 10 || t - shown > SETTLE);
      if (!light && ((hurried && (shown || t - hurried > 1)) || (calm && t > SEEN) || t > PATIENCE)) {
        light = t;
        onDawn();
        const name = box.current!.querySelector<SVGElement>(".logo")!;
        const [from, to] = [name.getBoundingClientRect(), document.querySelector("aside .logo")!.getBoundingClientRect()];
        landing = name.animate([{ transform: "none" },
          { transform: `translate(${to.left - from.left}px, ${to.top - from.top}px) scale(${to.width / from.width})` }],
        { duration: DAWN * 1000, easing: "cubic-bezier(0.7, 0, 0.2, 1)", fill: "forwards" });
      }
      const dawn = light ? Math.min(1, (t - light) / DAWN) : 0;
      eclipse?.draw(x * ratio, y * ratio, size * ratio, t, dawn * dawn * (3 - 2 * dawn));
      if (!eclipse) canvas.current!.style.opacity = String(1 - dawn);
      if (dawn < 1) frame = requestAnimationFrame(tick);
      else { eclipse?.close(); onDone(); }
    };
    frame = requestAnimationFrame(tick);
    const hurry = () => { skip.current = true; };
    window.addEventListener("keydown", hurry);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("keydown", hurry);
      landing?.cancel();
    };
  }, [onNamed, onDawn, onDone]);

  return (
    <div ref={box} className="opening" aria-hidden="true" onPointerDown={() => { skip.current = true; }}>
      <canvas ref={canvas} />
      {spot && <div style={{ left: spot.x - spot.wide / 2, top: spot.y - spot.wide * 0.064, width: spot.wide }}><Logo /></div>}
    </div>
  );
}
