import { Body, GeoVector, Illumination, SiderealTime } from "astronomy-engine";

// The real sky behind Earth. Directions are true; the Sun, Moon and planets are drawn
// far larger than life, because at true scale the planets would be single points.

type Vec = [number, number, number];
type Camera = { right: Vec; up: Vec; forward: Vec };
export type SkyView = {
  lng: number; lat: number;         // the point on Earth under the camera
  x: number; y: number;             // where that point is on screen, in CSS pixels
  globe: number;                    // radius of the globe on screen
};
type Planet = { name: string; at: Vec; toSun: Vec; radius: number; ring: number };

const RAD = Math.PI / 180;
const PLANETS: [Body, string, number][] = [
  [Body.Moon, "Moon", 25], [Body.Venus, "Venus", 6], [Body.Mars, "Mars", 6],
  [Body.Jupiter, "Jupiter", 12], [Body.Saturn, "Saturn", 9],
];

const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: Vec): Vec => { const n = Math.hypot(...a); return [a[0] / n, a[1] / n, a[2] / n]; };
const minus = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const direction = (lng: number, lat: number): Vec =>
  [Math.cos(lat * RAD) * Math.cos(lng * RAD), Math.cos(lat * RAD) * Math.sin(lng * RAD), Math.sin(lat * RAD)];

/** Which way you face when looking down at a point on Earth, measured against the stars. */
function camera(lng: number, lat: number, time: Date): Camera {
  const sky = lng + SiderealTime(time) * 15; // Earth's rotation turns longitude into sky position
  const [x, y, z] = direction(sky, lat);
  return {
    forward: [-x, -y, -z],
    right: [-Math.sin(sky * RAD), Math.cos(sky * RAD), 0],
    up: direction(sky + 180, 90 - lat),
  };
}

/** Pixels per unit. A stereographic view fits most of the sky while keeping circles round. */
const scaleFor = (width: number, height: number) => (Math.max(width, height) / 2) * 1.19;

function project(d: Vec, c: Camera, scale: number): [number, number] | null {
  const depth = 1 + dot(d, c.forward);
  return depth < 0.35 ? null : [(scale * dot(d, c.right)) / depth, (scale * dot(d, c.up)) / depth];
}

const place = (body: Body, time: Date): Vec => { const v = GeoVector(body, time, true); return [v.x, v.y, v.z]; };

/** True if the Moon would be in clear view beside the globe from this longitude. */
export function moonInView(view: SkyView, width: number, height: number, left: number, time: Date): boolean {
  const p = project(unit(place(Body.Moon, time)), camera(view.lng, view.lat, time), scaleFor(width, height));
  if (!p) return false;
  const [x, y] = [view.x + p[0], view.y - p[1]];
  return Math.hypot(...p) > view.globe + 45 && x > left + 40 && x < width - 60 && y > 60 && y < height - 110;
}

const QUAD = `#version 300 es
in vec2 corner; uniform vec4 box; out vec2 at;
void main() { at = corner; gl_Position = vec4(box.xy + corner * box.zw, 0, 1); }`;

const MILKY_WAY = `#version 300 es
precision highp float;
uniform sampler2D map; uniform vec2 center; uniform float scale; uniform mat3 view; out vec4 color;
void main() {
  vec2 q = (gl_FragCoord.xy - center) / scale;
  float r = dot(q, q);
  vec3 d = view * vec3(2.0 * q, 1.0 - r) / (1.0 + r);
  vec2 uv = vec2(0.5 - atan(d.y, d.x) / 6.2831853, 0.5 + asin(clamp(d.z, -1.0, 1.0)) / 3.14159265);
  color = vec4(textureLod(map, uv, 0.0).rgb * 0.8, 1);
}`;

const STAR_POINTS = `#version 300 es
in vec4 star; uniform mat3 view; uniform vec2 center, size; uniform float scale, ratio; out vec4 tint;
void main() {
  vec3 d = vec3(cos(star.y) * cos(star.x), cos(star.y) * sin(star.x), sin(star.y)) * view;
  vec2 p = center + d.xy * scale / (1.0 + d.z);
  gl_Position = d.z < -0.65 ? vec4(2, 2, 2, 1) : vec4(p / size * 2.0 - 1.0, 0, 1);
  float bright = clamp((6.2 - star.z) / 6.0, 0.0, 1.3);
  gl_PointSize = ratio * (1.5 + 3.8 * bright * bright);
  // Color index runs from hot blue stars (below 0) to cool orange ones (above 1.5).
  vec3 hue = star.w < 0.4 ? mix(vec3(0.66, 0.77, 1), vec3(1), clamp((star.w + 0.3) / 0.7, 0.0, 1.0))
                          : mix(vec3(1), vec3(1, 0.72, 0.45), clamp((star.w - 0.4) / 1.3, 0.0, 1.0));
  tint = vec4(hue, 0.28 + 0.8 * bright);
}`;
const STAR_COLOR = `#version 300 es
precision mediump float; in vec4 tint; out vec4 color;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  color = vec4(tint.rgb * tint.a * exp(-3.5 * r * r) * step(r, 1.0), 0);
}`;

const BODY = `#version 300 es
precision highp float;
in vec2 at; uniform sampler2D map; uniform vec3 light; uniform float extent, pixel, ring; out vec4 color;
void main() {
  vec2 p = at * extent; float r = length(p); float soft = pixel;
  color = vec4(0);
  if (r < 1.0 + soft) {
    vec3 n = vec3(p, sqrt(max(0.0, 1.0 - r * r)));
    vec2 uv = vec2(0.5 + atan(n.x, n.z) / 6.2831853, 0.5 + asin(clamp(n.y, -1.0, 1.0)) / 3.14159265);
    float lit = pow(max(dot(n, light), 0.0), 0.7);
    color = vec4(textureLod(map, uv, 1.0).rgb * (0.015 + 1.15 * lit), 1) * smoothstep(1.0 + soft, 1.0 - soft, r);
  }
  if (ring > 0.0) {
    float e = length(vec2(p.x, p.y / ring));
    float band = smoothstep(1.24, 1.34, e) * smoothstep(2.27, 2.2, e) * (1.0 - 0.85 * smoothstep(0.05, 0.02, abs(e - 1.99)));
    if (p.y < 0.0 || r > 1.0) color = mix(color, vec4(0.82, 0.74, 0.6, 1), band * (e < 1.95 ? 0.85 : 0.55));
  }
}`;
const SUN = `#version 300 es
precision highp float; in vec2 at; out vec4 color;
void main() {
  float r = length(at) * 14.0;
  float glow = smoothstep(1.1, 0.85, r) + 0.55 * exp(-0.9 * max(r - 1.0, 0.0)) + 0.16 * exp(-0.28 * r);
  color = vec4(vec3(1.0, 0.94, 0.84) * glow * smoothstep(1.0, 0.6, length(at)), 0);
}`;

function program(gl: WebGL2RenderingContext, vertex: string, fragment: string) {
  const p = gl.createProgram()!;
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(p, shader);
  }
  gl.bindAttribLocation(p, 0, vertex === QUAD ? "corner" : "star");
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`Sky shader: ${gl.getProgramInfoLog(p)}`);
  return { p, at: (name: string) => gl.getUniformLocation(p, name) };
}

/** "now" gives the moment to show, which is in the past during a replay. */
export function createSky(canvas: HTMLCanvasElement, labels: HTMLElement, now: () => number) {
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false });
  if (!gl) return null; // the globe still works over plain black
  const milkyWay = program(gl, QUAD, MILKY_WAY);
  const points = program(gl, STAR_POINTS, STAR_COLOR);
  const sphere = program(gl, QUAD, BODY);
  const sun = program(gl, QUAD, SUN);

  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const starBuffer = gl.createBuffer();
  let starCount = 0;
  let last: SkyView | null = null;
  let closed = false;
  let queued = 0;
  const redraw = () => {
    if (!queued && !closed) queued = requestAnimationFrame(() => { queued = 0; if (last && !closed) draw(last); });
  };

  const textures: Record<string, WebGLTexture> = {};
  const loadTexture = async (name: string) => {
    const image = new Image();
    image.src = `/sky/${name}.webp`;
    await image.decode();
    if (closed) return;
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, image);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    textures[name] = texture;
    redraw();
  };
  const loadStars = async () => {
    const flat: number[] = await (await fetch("/sky/stars.json")).json();
    if (closed) return;
    const data = Float32Array.from(flat, (v, i) => (i % 4 < 2 ? v * RAD : v));
    gl.bindBuffer(gl.ARRAY_BUFFER, starBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    starCount = data.length / 4;
    redraw();
  };
  // Scenery only: if a file fails to load, the rest still draws.
  for (const load of [loadStars(), ...["milky-way", "moon", "venus", "mars", "jupiter", "saturn"].map(loadTexture)]) {
    load.catch((e) => console.warn("Part of the sky didn’t load", e));
  }

  let sunAt: Vec = [1, 0, 0];
  let planets: Planet[] = [];
  let worked = 0;
  const locate = (time: Date) => {
    const sunPlace = place(Body.Sun, time);
    sunAt = unit(sunPlace);
    planets = PLANETS.map(([body, name, radius]) => {
      const at = place(body, time);
      const tilt = body === Body.Saturn ? Illumination(body, time).ring_tilt ?? 0 : 0;
      return { name, radius, at: unit(at), toSun: unit(minus(sunPlace, at)),
        ring: body === Body.Saturn ? Math.max(0.1, Math.abs(Math.sin(tilt * RAD))) : 0 };
    });
    worked = time.getTime();
  };
  const tags = Object.fromEntries(["Sun", ...PLANETS.map(([, name]) => name)].map((name) => {
    const tag = document.createElement("span");
    tag.textContent = name;
    tag.hidden = true;
    labels.append(tag);
    return [name, tag];
  }));

  function draw(view: SkyView) {
    last = view;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const [width, height] = [canvas.clientWidth, canvas.clientHeight];
    // Zoomed in, Earth fills the screen and there is no sky to draw.
    const hidden = view.globe > Math.hypot(width, height);
    canvas.style.visibility = labels.style.visibility = hidden ? "hidden" : "visible";
    if (hidden || !width || !height) return;
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    const time = new Date(now());
    if (Math.abs(time.getTime() - worked) > 60_000) locate(time);
    const c = camera(view.lng, view.lat, time);
    const scale = scaleFor(width, height);
    const matrix = [...c.right, ...c.up, ...c.forward];
    const center = [view.x * ratio, (height - view.y) * ratio] as const;

    gl!.viewport(0, 0, canvas.width, canvas.height);
    gl!.clearColor(0, 0, 0, 1);
    gl!.clear(gl!.COLOR_BUFFER_BIT);
    gl!.enableVertexAttribArray(0);

    const useQuad = (at: ReturnType<typeof program>, x: number, y: number, w: number, h: number) => {
      gl!.useProgram(at.p);
      gl!.bindBuffer(gl!.ARRAY_BUFFER, quad);
      gl!.vertexAttribPointer(0, 2, gl!.FLOAT, false, 0, 0);
      gl!.uniform4f(at.at("box"), x, y, w, h);
    };
    if (textures["milky-way"]) {
      gl!.disable(gl!.BLEND);
      useQuad(milkyWay, 0, 0, 1, 1);
      gl!.bindTexture(gl!.TEXTURE_2D, textures["milky-way"]);
      gl!.uniformMatrix3fv(milkyWay.at("view"), false, matrix);
      gl!.uniform2f(milkyWay.at("center"), ...center);
      gl!.uniform1f(milkyWay.at("scale"), scale * ratio);
      gl!.drawArrays(gl!.TRIANGLE_STRIP, 0, 4);
    }
    gl!.enable(gl!.BLEND);
    gl!.blendFunc(gl!.ONE, gl!.ONE_MINUS_SRC_ALPHA); // zero alpha adds light; full alpha covers
    if (starCount) {
      gl!.useProgram(points.p);
      gl!.bindBuffer(gl!.ARRAY_BUFFER, starBuffer);
      gl!.vertexAttribPointer(0, 4, gl!.FLOAT, false, 0, 0);
      gl!.uniformMatrix3fv(points.at("view"), false, matrix);
      gl!.uniform2f(points.at("center"), ...center);
      gl!.uniform2f(points.at("size"), canvas.width, canvas.height);
      gl!.uniform1f(points.at("scale"), scale * ratio);
      gl!.uniform1f(points.at("ratio"), ratio);
      gl!.drawArrays(gl!.POINTS, 0, starCount);
    }

    const shrink = Math.min(1, Math.max(0.6, width / 1100));
    const tag = (name: string, p: [number, number] | null, radius: number) => {
      const el = tags[name];
      const [x, y] = p ? [view.x + p[0], view.y - p[1]] : [0, 0];
      el.hidden = !p || Math.hypot(...p) < view.globe + radius + 4 || x < 0 || x > width - 60 || y < 0 || y > height - 20;
      if (!el.hidden) el.style.transform = `translate(${Math.round(x + radius + 8)}px, ${Math.round(y - 8)}px)`;
    };
    const box = (at: ReturnType<typeof program>, p: [number, number], half: number) =>
      useQuad(at, ((view.x + p[0]) / width) * 2 - 1, 1 - ((view.y - p[1]) / height) * 2, (half / width) * 2, (half / height) * 2);

    const sunSpot = project(sunAt, c, scale);
    if (sunSpot) {
      box(sun, sunSpot, 14 * 20 * shrink);
      gl!.drawArrays(gl!.TRIANGLE_STRIP, 0, 4);
    }
    tag("Sun", sunSpot, 24 * shrink);

    for (const planet of planets) {
      const p = project(planet.at, c, scale);
      const texture = textures[planet.name.toLowerCase()];
      tag(planet.name, texture ? p : null, planet.radius * shrink * (planet.ring ? 2.2 : 1));
      if (!p || !texture) continue;
      // Light the disc from the Sun's true direction, so the Moon shows its real phase.
      const facing = -dot(planet.toSun, planet.at);
      const nudged = project(unit([0, 1, 2].map((i) => planet.at[i] + 0.01 * planet.toSun[i]) as Vec), c, scale) ?? p;
      const [dx, dy] = [nudged[0] - p[0], nudged[1] - p[1]];
      const side = Math.sqrt(Math.max(0, 1 - facing * facing)) / (Math.hypot(dx, dy) || 1);
      const extent = planet.ring ? 2.4 : 1.1;
      const radius = planet.radius * shrink;
      box(sphere, p, radius * extent);
      gl!.bindTexture(gl!.TEXTURE_2D, texture);
      gl!.uniform3f(sphere.at("light"), dx * side, dy * side, facing);
      gl!.uniform1f(sphere.at("extent"), extent);
      gl!.uniform1f(sphere.at("pixel"), 0.8 / (radius * ratio));
      gl!.uniform1f(sphere.at("ring"), planet.ring);
      gl!.drawArrays(gl!.TRIANGLE_STRIP, 0, 4);
    }
  }

  return {
    draw,
    close() {
      closed = true;
      cancelAnimationFrame(queued);
      labels.replaceChildren();
    },
  };
}
