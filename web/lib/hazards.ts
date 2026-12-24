// Each hazard has its own shape as well as a color. The same 24x24 paths draw the
// symbols on the globe and in the toolbar.
export const HAZARDS = {
  earthquake: { label: "Earthquakes", one: "Earthquake", color: "#ffd84d",
    path: "M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18z M12 6a6 6 0 1 1 0 12a6 6 0 0 1 0-12z" },
  wildfire: { label: "Wildfires", one: "Wildfire", color: "#ff6a3d",
    path: "M12.500 1.500c.5 4.500 6.500 6.500 6.500 13a7 7 0 0 1-14 0c0-3 1.400-4.800 3-6.500c.2 1.800.9 2.900 2 3.500c-.4-3.600.4-7 2.500-10z" },
  storm: { label: "Storms", one: "Storm", color: "#ff9ff3",
    path: "M12 7a5 5 0 1 0 0 10a5 5 0 0 0 0-10z M12 10a2 2 0 1 1 0 4a2 2 0 0 1 0-4z M7 12C6.500 6 11 2.500 19 3C15.500 4 13.500 5.200 12.500 7.200z M17 12C17.500 18 13 21.500 5 21C8.500 20 10.500 18.800 11.500 16.800z" },
  flood: { label: "Floods", one: "Flood", color: "#5cc8ff",
    path: "M2 8c3-3.500 5-3.500 7-1.500s4 2 6 0s4-2 7 1v3.500c-3-3-5-3-7-1s-4 2-6 0s-4-2-7 1.500z M2 16c3-3.500 5-3.500 7-1.500s4 2 6 0s4-2 7 1v3.500c-3-3-5-3-7-1s-4 2-6 0s-4-2-7 1.500z" },
  iceberg: { label: "Icebergs", one: "Iceberg", color: "#ffffff",
    path: "M2.500 13L9 3l4 5.500l2.500-2.500L21.500 13z M5 15.500h14L15 21.500H9z" },
} as const;

export type Hazard = keyof typeof HAZARDS;
export const ALL_HAZARDS = Object.keys(HAZARDS) as Hazard[];

export const SOURCES: Record<string, string> = { usgs: "USGS", eonet: "NASA EONET", gdacs: "GDACS" };

export type EventProperties = {
  key: string;
  source: string;
  source_id: string;
  hazard: Hazard;
  title: string;
  magnitude: number | null;
  magnitude_unit: string | null;
  depth_km: number | null;
  ended: boolean;
  time: string;
};
export type EventCollection = GeoJSON.FeatureCollection<GeoJSON.Geometry, EventProperties>;

export type Change = { field: string; before: string | number | null; after: string | number | null };
export type Version = {
  id: number;
  source: string;
  source_id: string;
  hazard: Hazard;
  listing: "listed" | "withdrawn";
  observed_at: string;
  occurred_at: string;
  last_activity_at: string;
  closed_at: string | null;
  origin: string;
  title: string;
  review_status: string | null;
  alert_level: string | null;
  magnitude: number | null;
  magnitude_unit: string | null;
  depth_km: number | null;
  location: GeoJSON.Geometry;
  changes: Change[];
};
export type EventDetail = { versions: Version[]; track: [number, number][]; url: string | null };
export type SourceStatus = { source: string; last_success: string | null; late: boolean };

export async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, { signal });
  if (!response.ok) throw new Error(`${path} answered ${response.status}`);
  return response.json();
}

// EONET puts the agency's reference number in some names: "Wildfire in Kenya 1034721".
export const cleanTitle = (title: string) =>
  // USGS starts every title with the magnitude, which we already show separately.
  title.replace(/ \d{6,}$/, "").replace(/^M -?[\d.?]+ - /, "");

export function ago(iso: string, now: number): string {
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)} hr ago`;
  return `${Math.round(minutes / 1440)} days ago`;
}

export const dateTime = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

export function measure(v: Pick<Version, "hazard" | "magnitude" | "magnitude_unit">): string | null {
  if (v.magnitude === null) return null;
  if (v.hazard === "earthquake") return `M ${v.magnitude.toFixed(1)}`;
  const units: Record<string, string> = { kts: "knots", hectare: "hectares", "NM^2": "sq nautical miles" };
  if (!v.magnitude_unit) return null; // GDACS sends a meaningless 0 for floods
  return `${v.magnitude.toLocaleString()} ${units[v.magnitude_unit] ?? v.magnitude_unit}`;
}

export function describeChange({ field, before, after }: Change): string {
  const show = (value: string | number | null) => (value === null ? "none" : typeof value === "number" ? String(+value.toFixed(2)) : value);
  switch (field) {
    case "listing": return after === "withdrawn" ? "Withdrawn by the agency" : "Listed again";
    case "location": return `Moved ${after} km`;
    case "closed": return "Marked as over";
    case "review_status": return after === "reviewed" ? "Checked by a person" : `Status: ${show(before)} → ${show(after)}`;
    case "depth_km": return `Depth ${show(before)} → ${show(after)} km`;
    case "alert_level": return `Alert level ${show(before)} → ${show(after)}`;
    case "kind": return `Type ${show(before)} → ${show(after)}`;
    case "title": return `Renamed from “${show(before)}”`;
    default: return `Magnitude ${show(before)} → ${show(after)}`;
  }
}
