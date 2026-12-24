export type Timing = {
  count: number; typical_h: number; mean_h: number; lean_h: number;
  within_6h: number; within_12h: number; from_h: number; to_h: number;
};
type Gap = { closer_h: number; from_h: number; to_h: number };
export type Contest = { nasa: Timing | null; guess: Timing | null; ours: Timing | null; closer_than_nasa: Gap | null; closer_than_guess: Gap | null };
export type Forecast = { id: string; due: string; made: string; left_sun: string; glancing: boolean; url: string | null };
export type Arrived = Forecast & { arrived: string; error_h: number; guess_error_h: number | null };
export type Kind = { arrived: number; unrecorded: number; timing: Timing | null };
export type Scorecard = {
  arrived: Arrived[]; unrecorded: Forecast[]; waiting: (Forecast & { ours_due: string | null })[];
  surprises: { arrived: string; left_sun: string }[];
  direct: Kind; glancing: Kind; timing: Timing | null;
  versus: { nasa: Timing | null; guess: Timing | null };
  design: Contest; test: Contest;
  live: { arrived: string; nasa_h: number; ours_h: number }[];
  years: ({ year: number } & Partial<Timing>)[];
};

export const share = (k: Kind) => k.arrived / Math.max(1, k.arrived + k.unrecorded);

/** Whether one forecaster did better on everything the page compares, not just one figure. */
export const betterOnAll = (a: Timing, b: Timing) =>
  a.typical_h < b.typical_h && a.mean_h < b.mean_h && a.within_6h > b.within_6h && a.within_12h > b.within_12h;

/** A share people can picture: "1 in 4", "7 in 10". */
export const odds = (part: number) =>
  part <= 0 ? "none" : part < 0.4 ? `1 in ${Math.round(1 / part)}` : `${Math.round(part * 10)} in 10`;

/** What the past says about a forecast like this one, or null until there is enough of it. */
export function pastRecord(card: Scorecard, glancing: boolean): string | null {
  const kind = glancing ? card.glancing : card.direct;
  if (!kind.timing || kind.arrived + kind.unrecorded < 20) return null;
  return `About ${odds(share(kind))} forecasts of a ${glancing ? "glancing blow" : "direct hit"} since 2023 have a recorded arrival. `
    + `When one arrives, it’s typically within ${Math.round(kind.timing.typical_h)} hours of NASA’s time.`;
}
