export type Photo = { small: string; large: string; taken: string; sol: number; camera: string };
export type Rover = {
  name: string; checked_at: string; lon: number; lat: number; sol: number;
  driven_km: number; route: [number, number][]; photos: Photo[];
};
export type Mars = { rovers: Rover[]; arrivals: { source_id: string; arrives: string; glancing: boolean }[] };

export const PLACES: Record<string, { where: string; landed: string; about: string }> = {
  Perseverance: { where: "Jezero Crater", landed: "2021-02-18", about: "Looking for signs of ancient life where a river once met a lake, and collecting rock samples." },
  Curiosity: { where: "Gale Crater", landed: "2012-08-06", about: "Climbing a mountain of layered rock to read how Mars lost its water." },
};

/** The time of day at a longitude on Mars, using NASA's Mars24 formula. A Mars day is 24 h 39 min. */
export function marsTime(time: number, lon: number): string {
  // Mars time counts from atomic time, which is 69.184 seconds ahead of UTC.
  const days = time / 86_400_000 + 2440587.5 + 69.184 / 86400;
  const sols = (days - 2451549.5) / 1.0274912517 + 44796 - 0.0009626;
  const hours = ((((sols + lon / 360) % 1) + 1) % 1) * 24;
  const minutes = Math.floor(hours * 60);
  const h = Math.floor(minutes / 60);
  return `${h % 12 || 12}:${String(minutes % 60).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
}
