"use client";

import * as maplibregl from "maplibre-gl";
import { useEffect, useRef, useState } from "react";
import {
  DAY, liveTiles, loadLiveTile, LOCAL_DAY, LOCAL_NIGHT, LOCAL_ZOOM, MAX_ZOOM, NIGHT, openingLongitude, SIDE, subsolarPoint, sunFrom, type View,
} from "@/lib/earth";
import { loadAuroraTile, showOnGlobe, unpack, type AuroraMap, type City } from "@/lib/aurora";
import { CORNERS, createNight } from "@/lib/night";
import type { Scene, Storm } from "@/lib/replay";
import type { EarthView } from "./SolarSystem";
import { createSky, moonInView, type SkyView } from "@/lib/sky";
import { cleanTitle, HAZARDS, measure, SEVERITY, type EventCollection, type EventProperties, type Hazard } from "@/lib/hazards";

export type Focus = { key: string; at: [number, number]; track: [number, number][] };
type Props = {
  events: EventCollection | null;
  shown: Hazard[];
  view: View;
  focus: Focus | null;
  onSelect: (key: string | null) => void;
  aurora: AuroraMap | null;                     // drawn as a glow, if given
  home: City | null;                            // the place someone is checking for auroras
  away: boolean;                                // the solar system is showing instead
  looking: { current: EarthView };              // kept up to date with what the globe shows
  onFar: (far: boolean) => void;                // the visitor zoomed well out, or came back in
  storm: Storm | null;                          // a past storm being replayed
  scene: Scene | null;                          // and the moment it has reached
  onReady: () => void;                          // the globe can be seen, or never will be
};
type Expression = maplibregl.ExpressionSpecification;

const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
const EVENT_LAYERS = ["quakes", "symbols", "specks"];
const NASA = '<a href="https://earthdata.nasa.gov/gibs" target="_blank">NASA GIBS</a>';
const english: Expression = ["coalesce", ["get", "name:en"], ["get", "name:latin"], ["get", "name"]];

const magnitude: Expression = ["coalesce", ["get", "magnitude"], 0];
const bySeverity = (value: (s: (typeof SEVERITY)[number], i: number) => string) => ["step", magnitude,
  value(SEVERITY[0], 0), ...SEVERITY.slice(1).flatMap((s, i) => [s.from, value(s, i + 1)])] as unknown as Expression;
// Below this, thousands of quakes are drawn as plain specks.
const SPECK = 4;
const isQuake: Expression = ["==", ["get", "hazard"], "earthquake"];
const filters = (shown: Hazard[]): Record<string, Expression> => {
  const visible: Expression = ["in", ["get", "hazard"], ["literal", shown]];
  return {
    specks: ["all", isQuake, ["<", magnitude, SPECK], visible],
    quakes: ["all", isQuake, [">=", magnitude, SPECK], visible],
    symbols: ["all", ["!", isQuake], visible],
  };
};

const ROOM = 1.6; // how many zoom levels out from the opening view the globe can go
const VIEWS: View[] = ["live", "day", "night"];

/** Each view is two layers: the whole Earth from this site, then NASA's detail on top. */
function satellite(id: View, near: string, far: string, view: View) {
  const source = (tiles: string, minzoom: number, maxzoom: number): maplibregl.RasterSourceSpecification =>
    ({ type: "raster", tiles: [new URL(tiles, location.href).href.replaceAll("%7B", "{").replaceAll("%7D", "}")],
      tileSize: 256, minzoom, maxzoom, attribution: NASA });
  const layer = (name: string): maplibregl.RasterLayerSpecification =>
    ({ id: name, type: "raster", source: name, layout: { visibility: id === view ? "visible" : "none" } });
  return {
    sources: { [`${id}-far`]: source(far, 0, LOCAL_ZOOM), [id]: source(near, LOCAL_ZOOM + 1, MAX_ZOOM) },
    layers: [layer(`${id}-far`), layer(id)],
  };
}

function buildStyle(view: View, startZoom: number): maplibregl.StyleSpecification {
  const sun = liveTiles(Date.now());
  const views = [
    satellite("live", sun, sun, view),
    satellite("day", DAY, LOCAL_DAY, view),
    satellite("night", NIGHT, LOCAL_NIGHT, view),
  ];
  const place = (id: string, filter: Expression, minzoom: number, maxzoom: number, size: number, font: string) => ({
    id, type: "symbol", source: "places", "source-layer": "place", filter, minzoom, maxzoom,
    layout: { "text-field": english, "text-font": [font], "text-size": size, "text-max-width": 7, "text-padding": 6 },
    paint: { "text-color": "#fff", "text-opacity": 0.85, "text-halo-color": "#000000b0", "text-halo-width": 1.2 },
  }) as maplibregl.SymbolLayerSpecification;

  // Marks shrink with the globe when it is zoomed out, or they would bury it.
  const sized = (size: Expression): Expression =>
    ["interpolate", ["linear"], ["zoom"], startZoom - ROOM, ["*", 0.45, size], startZoom, size] as unknown as Expression;

  return {
    version: 8,
    projection: { type: "globe" },
    glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
    sources: {
      ...views[0].sources, ...views[1].sources, ...views[2].sources,
      places: { type: "vector", url: "https://tiles.openfreemap.org/planet" },
      events: { type: "geojson", data: EMPTY },
      track: { type: "geojson", data: EMPTY },
      focus: { type: "geojson", data: EMPTY },
    },
    layers: [
      { id: "space", type: "background", paint: { "background-color": "#05080f" } },
      ...views.flatMap((v) => v.layers),
      { id: "borders", type: "line", source: "places", "source-layer": "boundary",
        filter: ["all", ["==", ["get", "admin_level"], 2], ["!=", ["get", "maritime"], 1]],
        paint: { "line-color": "#fff", "line-opacity": 0.28, "line-width": 0.7 } },
      place("countries", ["all", ["==", ["get", "class"], "country"], ["<=", ["coalesce", ["get", "rank"], 9], ["step", ["zoom"], 1, 3, 3]]], 1.5, 6, 12, "Noto Sans Bold"),
      place("cities", ["all", ["==", ["get", "class"], "city"], ["<=", ["coalesce", ["get", "rank"], 99], 7]], 4, 9, 12, "Noto Sans Regular"),
      { id: "track", type: "line", source: "track", layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": HAZARDS.storm.color, "line-width": 2, "line-dasharray": [1, 2] } },
      { id: "specks", type: "circle", source: "events", filter: filters([]).specks,
        paint: { "circle-radius": ["interpolate", ["linear"], magnitude, 1, 0.9, 4, 2],
          "circle-color": bySeverity((q) => q.color), "circle-opacity": 0.85 } },
      { id: "quakes", type: "symbol", source: "events", filter: filters([]).quakes,
        layout: { "icon-image": bySeverity((_, n) => `quake-${n}`), "symbol-sort-key": magnitude,
          "icon-allow-overlap": true, "icon-ignore-placement": true,
          "icon-size": sized(["interpolate", ["linear"], magnitude, 4, 0.26, 5, 0.42, 6, 0.7, 7, 1.05, 8, 1.6]) } },
      { id: "symbols", type: "symbol", source: "events", filter: filters([]).symbols,
        layout: { "icon-image": ["get", "hazard"], "icon-allow-overlap": true, "icon-ignore-placement": true,
          "icon-size": sized(["match", ["get", "hazard"], "storm", 1.25, "wildfire", 0.65, 0.8]) },
        paint: { "icon-opacity": ["case", ["get", "ended"], 0.6, 1] } },
      { id: "focus", type: "symbol", source: "focus",
        layout: { "icon-image": "focus", "icon-allow-overlap": true, "icon-ignore-placement": true } },
    ],
  };
}

/** Draws a hazard's symbol with a dark edge, so it stands out on snow as well as on sea. */
function drawSymbol(hazard: Hazard): ImageData {
  const context = new OffscreenCanvas(56, 56).getContext("2d")!;
  context.setTransform(2, 0, 0, 2, 4, 4);
  const path = new Path2D(HAZARDS[hazard].path);
  context.lineWidth = 2.5;
  context.lineJoin = "round";
  context.strokeStyle = "#000000c0";
  context.stroke(path);
  context.fillStyle = HAZARDS[hazard].color;
  context.fill(path);
  return context.getImageData(0, 0, 56, 56);
}

function draw(size: number, paint: (context: OffscreenCanvasRenderingContext2D) => void): ImageData {
  const context = new OffscreenCanvas(size, size).getContext("2d")!;
  paint(context);
  return context.getImageData(0, 0, size, size);
}

/** An earthquake: a sharp diamond in its severity color, clear enough to see the ground through. */
const drawQuake = (color: string) => draw(96, (c) => {
  const diamond = (r: number) => { c.beginPath(); c.moveTo(48, 48 - r); c.lineTo(48 + r, 48); c.lineTo(48, 48 + r); c.lineTo(48 - r, 48); c.closePath(); };
  diamond(38);
  c.fillStyle = `${color}38`; c.fill();
  c.lineWidth = 9; c.strokeStyle = "#00000090"; c.stroke();
  c.lineWidth = 5; c.strokeStyle = color; c.stroke();
  diamond(9);
  c.fillStyle = color; c.fill();
});

/** The selected event: four corner marks around it. */
const drawFocus = () => draw(128, (c) => {
  c.lineWidth = 3; c.strokeStyle = "#fff"; c.translate(64, 64);
  for (let i = 0; i < 4; i++) {
    c.beginPath(); c.moveTo(-56, -38); c.lineTo(-56, -56); c.lineTo(-38, -56); c.stroke();
    c.rotate(Math.PI / 2);
  }
});

export default function Globe({ events, shown, view, focus, onSelect, aurora, home: place, away, looking, onFar, storm, scene, onReady }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const skyCanvas = useRef<HTMLCanvasElement>(null);
  const skyLabels = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<maplibregl.Map | null>(null);
  const [failed, setFailed] = useState(false);
  const select = useRef(onSelect);
  const goFar = useRef(onFar);
  const drawn = useRef(onReady);
  const isAway = useRef(away);
  const home = useRef(2);
  // The moment the globe shows: now, except in a replay.
  const replayed = useRef<number | null>(null);
  const moment = () => replayed.current ?? Date.now();
  const redrawSky = useRef(() => {});
  const firstView = useRef(view);
  useEffect(() => { select.current = onSelect; goFar.current = onFar; drawn.current = onReady; isAway.current = away; }, [onSelect, onFar, onReady, away]);

  useEffect(() => {
    maplibregl.setWorkerUrl("/maplibre/maplibre-gl-worker.mjs");
    maplibregl.addProtocol("live", loadLiveTile);
    maplibregl.addProtocol("aurora", loadAuroraTile);
    const { clientWidth, clientHeight } = box.current!;
    // On wide screens the globe is centered in the space beside the text.
    const left = clientWidth > 760 ? SIDE : 0;
    const bottom = clientWidth > 760 ? 40 : 0;
    const globeSize = 0.4 * Math.min(clientWidth - left, clientHeight - bottom);
    const startZoom = 2 + Math.log2((2 * globeSize) / 540);
    const middle = { x: (clientWidth + left) / 2, y: (clientHeight - bottom) / 2, globe: globeSize };
    const now = new Date();
    const lng = openingLongitude(now.getTime(), (l) =>
      moonInView({ lng: l, lat: 18, ...middle }, clientWidth, clientHeight, left, now));
    let m: maplibregl.Map;
    try {
      m = new maplibregl.Map({
        container: box.current!,
        style: buildStyle(firstView.current, startZoom),
        center: [lng, 18],
        zoom: startZoom,
        minZoom: Math.max(-2, startZoom - ROOM), // MapLibre goes no lower than -2
        maxZoom: MAX_ZOOM + 1,
        dragRotate: false,
        pitchWithRotate: false,
        attributionControl: false,
      });
    } catch {
      setFailed(true); // no WebGL2
      drawn.current();
      return;
    }
    m.touchZoomRotate.disableRotation();
    m.touchPitch.disable();
    m.keyboard.disableRotation();
    m.setPadding({ top: 0, right: 0, left, bottom });
    m.addControl(new maplibregl.AttributionControl({ compact: true,
      customAttribution: "Planets: Solar System Scope" }), "top-right");
    // The credits start folded behind the info button.
    const credits = box.current!.querySelector(".maplibregl-ctrl-attrib");
    credits?.classList.remove("maplibregl-compact-show");
    credits?.removeAttribute("open");
    // Earth's own photos are enough to show it. Labels and details come from elsewhere and can follow.
    const shows = (e: maplibregl.MapSourceDataEvent) => {
      if (e.sourceId !== `${firstView.current}-far` || !e.tile || !m.isSourceLoaded(e.sourceId)) return;
      m.off("sourcedata", shows);
      m.once("render", () => drawn.current());
      m.triggerRepaint();
    };
    m.on("sourcedata", shows);

    let sky: ReturnType<typeof createSky> = null;
    try {
      sky = createSky(skyCanvas.current!, skyLabels.current!, moment);
    } catch (e) {
      console.warn("The sky can’t be drawn", e); // the globe still works over black
    }
    const drawSky = () => {
      const center = m.getCenter();
      const { x, y } = m.project(center);
      const view: SkyView = { lng: center.lng, lat: center.lat, x, y, globe: globeSize * 2 ** (m.getZoom() - startZoom) };
      // A sphere seen from nearby looks smaller than it is, and MapLibre's camera is 1.5 screens away.
      const radius = (256 * 2 ** m.getZoom()) / Math.PI / Math.cos((center.lat * Math.PI) / 180);
      const camera = clientHeight * 1.5;
      looking.current = { lng: center.lng, lat: center.lat, pixels: (camera * radius) / Math.sqrt((camera + radius) ** 2 - radius ** 2) };
      sky?.draw(view);
    };
    redrawSky.current = drawSky;
    m.on("move", drawSky);
    m.on("resize", drawSky);
    home.current = startZoom;
    // Once the globe is small, the page offers the solar system. It never goes there by itself.
    // The map also dips outward when flying between events, so check that a person did it. Going by
    // the size on screen, not the zoom, because the same zoom looks bigger away from the equator.
    let zoomedOut = -Infinity;
    const canvas = m.getCanvasContainer();
    canvas.addEventListener("wheel", (e) => { if (e.deltaY > 0) zoomedOut = performance.now(); }, { passive: true });
    canvas.addEventListener("touchmove", (e) => { if (e.touches.length === 2) zoomedOut = performance.now(); }, { passive: true });
    canvas.addEventListener("keydown", (e) => { if (e.key === "-") zoomedOut = performance.now(); });
    drawSky();
    const fullSize = looking.current.pixels;
    let far = false;
    m.on("zoom", () => {
      const size = looking.current.pixels / fullSize;
      const next = far ? size < 0.85 : size < 0.72 && !isAway.current && performance.now() - zoomedOut < 1000;
      if (next !== far) goFar.current((far = next));
    });

    m.on("style.load", () => {
      m.setSky({ "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 0, 0.22, 4, 0.22, 6, 0] });
      for (const hazard of ["wildfire", "storm", "flood", "iceberg"] as const) {
        m.addImage(hazard, drawSymbol(hazard), { pixelRatio: 2.4 });
      }
      SEVERITY.forEach((q, i) => m.addImage(`quake-${i}`, drawQuake(q.color), { pixelRatio: 2 }));
      m.addImage("focus", drawFocus(), { pixelRatio: 2 });
      setMap(m);
    });

    // Small marks are hard to hit, so search a few pixels around the pointer.
    const near = (p: maplibregl.Point) => {
      const layers = EVENT_LAYERS.filter((id) => m.getLayer(id));
      const hits = m.queryRenderedFeatures([[p.x - 5, p.y - 5], [p.x + 5, p.y + 5]], { layers });
      return hits[0]?.properties as EventProperties | undefined;
    };
    const label = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 14, className: "label" });
    m.on("mousemove", (e) => {
      const hit = near(e.point);
      m.getCanvas().style.cursor = hit ? "pointer" : "";
      const size = hit?.hazard === "earthquake" ? measure(hit) : null;
      if (hit) label.setLngLat(e.lngLat).setText([size, cleanTitle(hit.title)].filter(Boolean).join("  ")).addTo(m);
      else label.remove();
    });
    m.on("mouseout", () => label.remove());
    m.on("click", (e) => select.current(near(e.point)?.key ?? null));

    const moveSun = setInterval(() => {
      for (const id of ["live-far", "live"]) {
        m.getSource<maplibregl.RasterTileSource>(id)?.setTiles([liveTiles(Date.now())]);
      }
    }, 300_000);

    // Turn slowly until the visitor takes over.
    let spinning = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame = 0;
    let last = 0;
    const stop = () => { spinning = false; };
    const spin = (t: number) => {
      if (!spinning || isAway.current) return;
      const { lng, lat } = m.getCenter();
      m.setCenter([lng - Math.min(t - last, 100) * 0.0015, lat]);
      last = t;
      frame = requestAnimationFrame(spin);
    };
    m.once("idle", () => { last = performance.now(); frame = requestAnimationFrame(spin); });
    window.addEventListener("pointerdown", stop);
    window.addEventListener("wheel", stop, { passive: true });
    window.addEventListener("keydown", stop);

    return () => {
      stop();
      cancelAnimationFrame(frame);
      clearInterval(moveSun);
      window.removeEventListener("pointerdown", stop);
      window.removeEventListener("wheel", stop);
      window.removeEventListener("keydown", stop);
      setMap(null);
      sky?.close();
      m.remove();
    };
  }, [looking]);

  useEffect(() => {
    if (map && events) map.getSource<maplibregl.GeoJSONSource>("events")?.setData(events);
  }, [map, events]);

  // Come back to the whole globe, not to the zoom that led away from it. Wait until it has faded out.
  useEffect(() => {
    if (!map || !away) return;
    const timer = setTimeout(() => {
      // The same zoom level shows a bigger globe near the poles, so take that back out.
      const flat = (degrees: number) => Math.cos((degrees * Math.PI) / 180);
      map.jumpTo({ zoom: home.current + Math.log2(flat(map.getCenter().lat) / flat(18)) });
    }, 700);
    return () => clearTimeout(timer);
  }, [map, away]);

  useEffect(() => {
    if (!map) return;
    for (const id of VIEWS) {
      for (const layer of [`${id}-far`, id]) {
        map.setLayoutProperty(layer, "visibility", id === view ? "visible" : "none");
      }
    }
  }, [map, view]);

  // Light the edge of the atmosphere from the sun's real direction.
  useEffect(() => {
    if (!map) return;
    let last = 0;
    const light = () => {
      if (performance.now() - last < 200) return;
      last = performance.now();
      const { lng, lat } = map.getCenter();
      const sun = sunFrom(lng, lat, moment());
      map.setLight({ anchor: "viewport",
        position: view === "live" || storm ? [1.5, sun.bearing, sun.distance] : [1.5, 0, view === "day" ? 0 : 180] });
    };
    light();
    map.on("move", light);
    return () => { map.off("move", light); };
  }, [map, view, storm]);

  // A replay lays the night side over the daytime Earth, and redraws it as the storm goes by.
  const night = useRef<ReturnType<typeof createNight> | null>(null);
  const nextNight = useRef(0);
  const following = useRef(true); // keep the night side in view until the visitor moves the globe
  useEffect(() => {
    if (!map || !storm) return;
    const made = night.current = createNight(storm.magnetic, map.getContainer().clientWidth > 760);
    following.current = true;
    map.addSource("night-side", { type: "canvas", canvas: made.canvas, coordinates: CORNERS, animate: false });
    map.addLayer({ id: "night-side", type: "raster", source: "night-side", paint: { "raster-fade-duration": 0 } }, "borders");
    // Flat maps stop short of the poles, which would leave a hole of daylight at the South Pole.
    // It is dark there from March to September. The North Pole is light, so it can stay as it is.
    map.addSource("south-pole", { type: "geojson", data: { type: "Polygon",
      coordinates: [[...Array.from({ length: 73 }, (_, i) => [i * 5 - 180, -84.9]), [180, -90], [-180, -90], [-180, -84.9]]] } });
    map.addLayer({ id: "south-pole", type: "fill", source: "south-pole", paint: { "fill-color": "#3c506d", "fill-antialias": false } }, "night-side");
    // Moving the camera every frame would cancel a drag before it began, so stop at the first touch.
    const taken = () => { following.current = false; };
    const surface = map.getCanvasContainer();
    surface.addEventListener("pointerdown", taken);
    surface.addEventListener("wheel", taken, { passive: true });
    surface.addEventListener("keydown", taken);
    return () => {
      surface.removeEventListener("pointerdown", taken);
      surface.removeEventListener("wheel", taken);
      surface.removeEventListener("keydown", taken);
      night.current = null;
      replayed.current = null;
      if (!map.getStyle()) return; // the whole map is already gone
      map.removeLayer("night-side");
      map.removeSource("night-side");
      map.removeLayer("south-pole");
      map.removeSource("south-pole");
      redrawSky.current();
    };
  }, [map, storm]);

  const onEarth = scene?.scene === "earth";
  useEffect(() => { if (onEarth) following.current = true; }, [onEarth]);
  useEffect(() => {
    const made = night.current;
    if (!map || !made || !scene) return;
    replayed.current = scene.time;
    // Midnight a little to one side, so the edge of the day shows. The view starts over the
    // equator, where Australia's night can be seen, then moves north for Europe and America.
    const north = Math.min(1, Math.max(0, (scene.time - Date.parse(storm!.hit)) / (5 * 3_600_000)));
    const lat = 36 * north * north * (3 - 2 * north);
    // The same zoom level shows a bigger globe away from the equator, so keep its size steady.
    const zoom = home.current + Math.log2(Math.cos((lat * Math.PI) / 180) / Math.cos((18 * Math.PI) / 180));
    if (following.current && !place) map.jumpTo({ center: [subsolarPoint(scene.time).lng + 180 - 30, lat], zoom });
    else redrawSky.current();
    if (scene.scene !== "earth") return;
    // The globe turns every frame, but the night side changes slowly. Redrawing it takes much
    // longer, so do that less often, and less often still on a slow device.
    let gone = false;
    const show = () => {
      const source = map.getSource<maplibregl.CanvasSource>("night-side");
      if (gone || !source) return;
      const began = performance.now();
      made.draw(scene.time, scene.kp);
      source.play(); // pausing again uploads the picture once
      source.pause();
      map.triggerRepaint();
      const done = performance.now();
      nextNight.current = done + Math.max(40, 5 * (done - began));
    };
    const wait = nextNight.current - performance.now();
    if (wait <= 0) show();
    const timer = wait > 0 ? setTimeout(show, wait) : undefined; // so the last moment is always drawn
    if (!made.ready) made.loaded.then(show);
    return () => { gone = true; clearTimeout(timer); };
  }, [map, scene, place, storm]);

  useEffect(() => {
    if (!map) return;
    for (const [layer, filter] of Object.entries(filters(shown))) map.setFilter(layer, filter);
  }, [map, shown]);

  useEffect(() => {
    if (!map) return;
    const feature = (geometry: GeoJSON.Geometry): GeoJSON.Feature => ({ type: "Feature", properties: {}, geometry });
    map.getSource<maplibregl.GeoJSONSource>("focus")?.setData(focus ? feature({ type: "Point", coordinates: focus.at }) : EMPTY);
    map.getSource<maplibregl.GeoJSONSource>("track")?.setData(
      focus && focus.track.length > 1 ? feature({ type: "LineString", coordinates: unwrap(focus.track) }) : EMPTY);
    if (focus) map.flyTo({ center: focus.at, zoom: Math.max(map.getZoom(), 4), duration: 1800 });
  }, [map, focus]);

  const [glow, glowFor] = [aurora?.grid, aurora?.for];
  useEffect(() => {
    if (!map || !glow || !glowFor) return;
    showOnGlobe(unpack(glow));
    map.addSource("aurora", { type: "raster", tiles: [`aurora://{z}/{x}/{y}/${glowFor}`], tileSize: 256, maxzoom: 3, attribution: "Aurora: NOAA" });
    map.addLayer({ id: "aurora", type: "raster", source: "aurora", paint: { "raster-opacity": 0.85 } }, "borders");
    return () => {
      if (!map.getStyle()) return; // the whole map is already gone
      map.removeLayer("aurora");
      map.removeSource("aurora");
    };
  }, [map, glow, glowFor]);

  useEffect(() => {
    if (!map || !place) return;
    const at: [number, number] = [place.lon, place.lat];
    map.getSource<maplibregl.GeoJSONSource>("focus")?.setData({ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: at } });
    // Look a little poleward, so the glow is in view as well as the place.
    const lat = Math.max(-75, Math.min(75, place.lat + (place.magnetic > 0 ? 1 : -1) * 9));
    // The same zoom level shows a bigger globe near the poles, so take that back out.
    const zoom = home.current + 0.7 + Math.log2(Math.cos((lat * Math.PI) / 180));
    map.flyTo({ center: [place.lon, lat], zoom, duration: 1800 });
    return () => { if (map.getStyle()) map.getSource<maplibregl.GeoJSONSource>("focus")?.setData(EMPTY); };
  }, [map, place]);

  return (
    <>
      <canvas ref={skyCanvas} className="sky" aria-hidden="true" />
      <div ref={skyLabels} className="sky-labels" aria-hidden="true" />
      <div ref={box} className="globe" role="region" aria-label="Globe of current hazards" />
      {failed && <p className="notice">This browser can’t draw the 3D globe. Try a recent version of Chrome, Edge, Firefox or Safari.</p>}
    </>
  );
}

// A track crossing the 180° line jumps from 179 to -179. Keep it continuous,
// or the line is drawn the long way around the world.
function unwrap(track: [number, number][]): [number, number][] {
  let previous = track[0][0];
  return track.map(([lng, lat]) => {
    while (lng - previous > 180) lng -= 360;
    while (lng - previous < -180) lng += 360;
    previous = lng;
    return [lng, lat];
  });
}
