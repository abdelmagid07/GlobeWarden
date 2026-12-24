export const HAZARDS = {
  earthquake: { label: "Earthquakes", color: "#f6b73c" },
  wildfire: { label: "Wildfires", color: "#ff5b3a" },
  storm: { label: "Storms", color: "#c08bff" },
  flood: { label: "Floods", color: "#3f9dff" },
  iceberg: { label: "Icebergs", color: "#dff4ff" },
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
export const cleanTitle = (title: string) => title.replace(/ \d{6,}$/, "");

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
