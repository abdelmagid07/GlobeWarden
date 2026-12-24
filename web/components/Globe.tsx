"use client";

import * as maplibregl from "maplibre-gl";
import { useEffect, useRef, useState } from "react";
import { cleanTitle, HAZARDS, type EventCollection, type EventProperties, type Hazard } from "@/lib/hazards";

export type Focus = { key: string; at: [number, number]; track: [number, number][] };
type Props = {
  events: EventCollection | null;
  shown: Hazard[];
  focus: Focus | null;
  onSelect: (key: string | null) => void;
};

const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
const color = ["match", ["get", "hazard"],
  ...Object.entries(HAZARDS).flatMap(([name, h]) => [name, h.color]), "#fff",
] as unknown as maplibregl.ExpressionSpecification;

// Earthquake magnitude is logarithmic, so circles grow faster toward the top.
const radius = (scale: number) => ["case", ["==", ["get", "hazard"], "earthquake"],
  ["interpolate", ["linear"], ["coalesce", ["get", "magnitude"], 0],
    1, 1.2 * scale, 3, 2 * scale, 5, 5 * scale, 6, 9 * scale, 7, 14 * scale, 8, 22 * scale],
  5 * scale] as unknown as maplibregl.ExpressionSpecification;

export default function Globe({ events, shown, focus, onSelect }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<maplibregl.Map | null>(null);
  const [failed, setFailed] = useState(false);
  const select = useRef(onSelect);
  useEffect(() => { select.current = onSelect; }, [onSelect]);

  useEffect(() => {
    maplibregl.setWorkerUrl("/maplibre/maplibre-gl-worker.mjs");
    let m: maplibregl.Map;
    try {
      m = new maplibregl.Map({
        container: box.current!,
        style: "https://tiles.openfreemap.org/styles/dark",
        center: [150, 12],
        zoom: window.innerWidth < 700 ? 0.9 : 2,
        attributionControl: { compact: true },
      });
    } catch {
      setFailed(true); // no WebGL2
      return;
    }
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");

    m.on("style.load", () => {
      m.setProjection({ type: "globe" });
      m.setSky({ "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 0, 1, 5, 1, 7, 0] });
      restyle(m);
      // On phones the header and panel cover the top and bottom, so center between them.
      if (window.innerWidth <= 700) m.setPadding({ top: 150, bottom: window.innerHeight * 0.38, left: 0, right: 0 });
      m.addSource("events", { type: "geojson", data: EMPTY });
      m.addSource("track", { type: "geojson", data: EMPTY });
      m.addSource("focus", { type: "geojson", data: EMPTY });
      m.addLayer({ id: "glow", type: "circle", source: "events",
        paint: { "circle-color": color, "circle-radius": radius(2.4), "circle-blur": 1, "circle-opacity": 0.45 } });
      m.addLayer({ id: "track", type: "line", source: "track", layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#fff", "line-opacity": 0.7, "line-width": 2 } });
      m.addLayer({ id: "dots", type: "circle", source: "events",
        // Big events draw last, so small ones never hide them.
        layout: { "circle-sort-key": ["coalesce", ["get", "magnitude"], 0] },
        paint: { "circle-color": color, "circle-radius": radius(1),
          "circle-opacity": ["case", ["get", "ended"], 0.45, 0.85],
          "circle-stroke-color": "#05070d", "circle-stroke-width": 0.5 } });
      m.addLayer({ id: "focus", type: "circle", source: "focus",
        paint: { "circle-radius": 18, "circle-opacity": 0, "circle-stroke-color": "#fff", "circle-stroke-width": 2 } });
      setMap(m);
    });

    // Small dots are hard to hit, so search a few pixels around the pointer.
    const near = (p: maplibregl.Point) => {
      const hits = m.getLayer("dots")
        ? m.queryRenderedFeatures([[p.x - 6, p.y - 6], [p.x + 6, p.y + 6]], { layers: ["dots"] }) : [];
      return hits[0]?.properties as EventProperties | undefined;
    };
    const label = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 12, className: "label" });
    m.on("mousemove", (e) => {
      const hit = near(e.point);
      m.getCanvas().style.cursor = hit ? "pointer" : "";
      if (hit) label.setLngLat(e.lngLat).setText(cleanTitle(hit.title)).addTo(m);
      else label.remove();
    });
    m.on("mouseout", () => label.remove());
    m.on("click", (e) => select.current(near(e.point)?.key ?? null));

    // Turn slowly until the visitor takes over.
    let spinning = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame = 0;
    let last = performance.now();
    const stop = () => { spinning = false; };
    const spin = (t: number) => {
      if (!spinning) return;
      const { lng, lat } = m.getCenter();
      m.setCenter([lng - Math.min(t - last, 100) * 0.002, lat]);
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
    for (const layer of ["glow", "dots"]) map.setFilter(layer, ["in", ["get", "hazard"], ["literal", shown]]);
  }, [map, shown]);

  useEffect(() => {
    if (!map) return;
    const feature = (geometry: GeoJSON.Geometry): GeoJSON.Feature => ({ type: "Feature", properties: {}, geometry });
    map.getSource<maplibregl.GeoJSONSource>("focus")?.setData(focus ? feature({ type: "Point", coordinates: focus.at }) : EMPTY);
    map.getSource<maplibregl.GeoJSONSource>("track")?.setData(
      focus && focus.track.length > 1 ? feature({ type: "LineString", coordinates: unwrap(focus.track) }) : EMPTY);
    if (focus) map.flyTo({ center: focus.at, zoom: Math.max(map.getZoom(), 3.5), duration: 1600 });
  }, [map, focus]);

  return (
    <>
      <div ref={box} className="globe" role="region" aria-label="Globe of current hazards" />
      {failed && <p className="notice">This browser can’t draw the 3D globe. Try a recent version of Chrome, Edge, Firefox or Safari.</p>}
    </>
  );
}

// The stock dark style draws land and sea in nearly the same gray, and labels in two scripts.
function restyle(m: maplibregl.Map) {
  for (const layer of m.getStyle().layers) {
    if (layer.type === "background") m.setPaintProperty(layer.id, "background-color", "#1d2a3d");
    else if (layer.type === "fill" && layer.id === "water") m.setPaintProperty(layer.id, "fill-color", "#0a1322");
    else if (layer.type === "fill" && /^land(cover|use)/.test(layer.id)) m.setLayoutProperty(layer.id, "visibility", "none");
    else if (layer.type === "line" && layer.id.startsWith("boundary")) m.setPaintProperty(layer.id, "line-color", "#3a4a63");
    else if (layer.type === "symbol" && layer.id.startsWith("place")) {
      m.setLayoutProperty(layer.id, "text-field", ["coalesce", ["get", "name:en"], ["get", "name:latin"], ["get", "name"]]);
      m.setLayoutProperty(layer.id, "icon-image", "");
      m.setPaintProperty(layer.id, "text-color", "#8290a8");
    }
  }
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
