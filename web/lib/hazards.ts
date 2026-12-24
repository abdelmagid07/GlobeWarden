// Each hazard has its own shape as well as a color. The same 24x24 paths draw the
// symbols on the globe and in the interface.
export const HAZARDS = {
  earthquake: { label: "Earthquakes", one: "Earthquake", color: "#ffa629",
    path: "M12 2L22 12L12 22L2 12z M12 5.500L5.500 12L12 18.500L18.500 12z" },
  wildfire: { label: "Wildfires", one: "Wildfire", color: "#ff7847",
    path: "M12 2L17.500 9.500L19 15L15.500 21.500H8.500L5 15L7.500 10.500L9.500 13z" },
  storm: { label: "Storms", one: "Storm", color: "#f1f4ff",
    path: "M12 7a5 5 0 1 0 0 10a5 5 0 0 0 0-10z M12 10a2 2 0 1 1 0 4a2 2 0 0 1 0-4z M7 12C6.500 6 11 2.500 19 3C15.500 4 13.500 5.200 12.500 7.200z M17 12C17.500 18 13 21.500 5 21C8.500 20 10.500 18.800 11.500 16.800z" },
  flood: { label: "Floods", one: "Flood", color: "#4fb4ff",
    path: "M2 8L7 4L12 8L17 4L22 8V11.500L17 7.500L12 11.500L7 7.500L2 11.500z M2 16L7 12L12 16L17 12L22 16V19.500L17 15.500L12 19.500L7 15.500L2 19.500z" },
  iceberg: { label: "Icebergs", one: "Iceberg", color: "#b5e4f5",
    path: "M2.500 13L9 3l4 5.500l2.500-2.500L21.500 13z M5 15.500h14L15 21.500H9z" },
} as const;

// What a quake of each size can typically do, following USGS's general descriptions.
// Actual damage also depends on depth, distance and buildings.
export const SEVERITY = [
  { from: -10, label: "Rarely felt", color: "#8c9bab" },
  { from: 2.5, label: "Often felt", color: "#efe3a4" },
  { from: 4.5, label: "Can cause damage", color: "#ffa629" },
  { from: 6, label: "Can be destructive", color: "#ff4b2b" },
  { from: 7, label: "Major", color: "#d767ff" },
] as const;
export const severity = (magnitude: number | null) =>
  SEVERITY.findLast((s) => (magnitude ?? -10) >= s.from) ?? SEVERITY[0];

export type Hazard = keyof typeof HAZARDS;
export const ALL_HAZARDS = Object.keys(HAZARDS) as Hazard[];

export const SOURCES: Record<string, string> = { usgs: "USGS", eonet: "NASA EONET", gdacs: "GDACS",
  donki: "NASA DONKI", noaa: "NOAA", jpl: "NASA JPL" };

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
type Brief = { source_id: string; title: string; magnitude: number; time: string };
export type Space = {
  kp_now: Brief | null;
  kp_peak: Brief | null;
  flare: Brief | null;
  asteroid: Brief | null;
  arrivals: { source_id: string; left_sun: string; arrives: string; speed: number | null; glancing: boolean; url: string | null }[];
};

export type Eruption = {
  id: string; left_sun: string; tenth_au_at: string;
  longitude: number; latitude: number; half_angle: number; speed: number;
  arrives: string | null; glancing: boolean; url: string | null;
  ours: string | null; // when our own model expects it
};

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

/** "in 5 hr", for things that haven't happened yet. */
export function until(iso: string, now: number): string {
  const hours = (Date.parse(iso) - now) / 3_600_000;
  return hours < 1 ? "within the hour" : hours < 48 ? `in ${Math.round(hours)} hr` : `in ${Math.round(hours / 24)} days`;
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
