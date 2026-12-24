"use client";

import * as maplibregl from "maplibre-gl";
import { useEffect, useRef, useState } from "react";
import {
  DAY, liveTiles, loadLiveTile, LOCAL_DAY, LOCAL_NIGHT, LOCAL_ZOOM, MAX_ZOOM, NIGHT, openingLongitude, sunFrom, type View,
} from "@/lib/earth";
import { cleanTitle, HAZARDS, measure, type EventCollection, type EventProperties, type Hazard } from "@/lib/hazards";

export type Focus = { key: string; at: [number, number]; track: [number, number][] };
type Props = {
  events: EventCollection | null;
  shown: Hazard[];
  view: View;
  focus: Focus | null;
  onSelect: (key: string | null) => void;
};
type Expression = maplibregl.ExpressionSpecification;

const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
const EVENT_LAYERS = ["quakes", "symbols"];
const NASA = '<a href="https://earthdata.nasa.gov/gibs" target="_blank">NASA GIBS</a>';
const english: Expression = ["coalesce", ["get", "name:en"], ["get", "name:latin"], ["get", "name"]];

// Magnitude is logarithmic, so circles grow faster toward the top.
const quakeSize: Expression = ["interpolate", ["linear"], ["coalesce", ["get", "magnitude"], 0],
  1, 1, 2.5, 1.8, 4, 3.5, 5, 6, 6, 11, 7, 18, 8, 28];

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

function buildStyle(view: View): maplibregl.StyleSpecification {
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
      { id: "space", type: "background", paint: { "background-color": "#070b14" } },
      ...views.flatMap((v) => v.layers),
      { id: "borders", type: "line", source: "places", "source-layer": "boundary",
        filter: ["all", ["==", ["get", "admin_level"], 2], ["!=", ["get", "maritime"], 1]],
        paint: { "line-color": "#fff", "line-opacity": 0.28, "line-width": 0.7 } },
      place("countries", ["all", ["==", ["get", "class"], "country"], ["<=", ["coalesce", ["get", "rank"], 9], ["step", ["zoom"], 1, 3, 3]]], 1.5, 6, 12, "Noto Sans Bold"),
      place("cities", ["all", ["==", ["get", "class"], "city"], ["<=", ["coalesce", ["get", "rank"], 99], 7]], 4, 9, 12, "Noto Sans Regular"),
      { id: "track", type: "line", source: "track", layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": HAZARDS.storm.color, "line-width": 2, "line-dasharray": [1, 2] } },
      { id: "quakes", type: "circle", source: "events", filter: ["==", ["get", "hazard"], "earthquake"],
        layout: { "circle-sort-key": ["coalesce", ["get", "magnitude"], 0] },
        paint: {
          "circle-radius": quakeSize, "circle-color": HAZARDS.earthquake.color,
          // Small quakes are solid specks; larger ones are rings you can see the ground through.
          "circle-opacity": ["interpolate", ["linear"], ["coalesce", ["get", "magnitude"], 0], 2.5, 0.75, 5, 0.18],
          "circle-stroke-color": HAZARDS.earthquake.color,
          "circle-stroke-width": ["interpolate", ["linear"], ["coalesce", ["get", "magnitude"], 0], 2.5, 0, 4, 1, 6, 2],
        } },
      { id: "symbols", type: "symbol", source: "events", filter: ["!=", ["get", "hazard"], "earthquake"],
        layout: { "icon-image": ["get", "hazard"], "icon-allow-overlap": true, "icon-ignore-placement": true,
          "icon-size": ["match", ["get", "hazard"], "storm", 1.35, "wildfire", 0.8, 0.95] },
        paint: { "icon-opacity": ["case", ["get", "ended"], 0.6, 1] } },
      { id: "focus", type: "circle", source: "focus",
        paint: { "circle-radius": 24, "circle-opacity": 0, "circle-stroke-color": "#fff", "circle-stroke-width": 1.5 } },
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

export default function Globe({ events, shown, view, focus, onSelect }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<maplibregl.Map | null>(null);
  const [failed, setFailed] = useState(false);
  const select = useRef(onSelect);
  const firstView = useRef(view);
  useEffect(() => { select.current = onSelect; }, [onSelect]);

  useEffect(() => {
    maplibregl.setWorkerUrl("/maplibre/maplibre-gl-worker.mjs");
    maplibregl.addProtocol("live", loadLiveTile);
    const { clientWidth, clientHeight } = box.current!;
    let m: maplibregl.Map;
    try {
      m = new maplibregl.Map({
        container: box.current!,
        style: buildStyle(firstView.current),
        center: [openingLongitude(Date.now()), 18],
        zoom: 2 + Math.log2((0.88 * Math.min(clientWidth, clientHeight)) / 540),
        minZoom: 0,
        maxZoom: MAX_ZOOM + 1,
        attributionControl: { compact: false },
      });
    } catch {
      setFailed(true); // no WebGL2
      return;
    }
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");

    m.on("style.load", () => {
      m.setSky({ "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 0, 0.22, 4, 0.22, 6, 0] });
      for (const hazard of ["wildfire", "storm", "flood", "iceberg"] as const) {
        m.addImage(hazard, drawSymbol(hazard), { pixelRatio: 2.4 });
      }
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
      if (!spinning) return;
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
      m.remove();
    };
  }, []);

  useEffect(() => {
    if (map && events) map.getSource<maplibregl.GeoJSONSource>("events")?.setData(events);
  }, [map, events]);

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
      const sun = sunFrom(lng, lat, Date.now());
      map.setLight({ anchor: "viewport",
        position: view === "live" ? [1.5, sun.bearing, sun.distance] : [1.5, 0, view === "day" ? 0 : 180] });
    };
    light();
    map.on("move", light);
    return () => { map.off("move", light); };
  }, [map, view]);

  useEffect(() => {
    if (!map) return;
    const visible: Expression = ["in", ["get", "hazard"], ["literal", shown]];
    map.setFilter("quakes", ["all", ["==", ["get", "hazard"], "earthquake"], visible]);
    map.setFilter("symbols", ["all", ["!=", ["get", "hazard"], "earthquake"], visible]);
  }, [map, shown]);

  useEffect(() => {
    if (!map) return;
    const feature = (geometry: GeoJSON.Geometry): GeoJSON.Feature => ({ type: "Feature", properties: {}, geometry });
    map.getSource<maplibregl.GeoJSONSource>("focus")?.setData(focus ? feature({ type: "Point", coordinates: focus.at }) : EMPTY);
    map.getSource<maplibregl.GeoJSONSource>("track")?.setData(
      focus && focus.track.length > 1 ? feature({ type: "LineString", coordinates: unwrap(focus.track) }) : EMPTY);
    if (focus) map.flyTo({ center: focus.at, zoom: Math.max(map.getZoom(), 4), duration: 1800 });
  }, [map, focus]);

  return (
    <>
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
