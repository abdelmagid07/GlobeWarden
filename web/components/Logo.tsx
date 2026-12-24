import { useId, type CSSProperties } from "react";

// The name, drawn rather than typed. The O is an eclipse: the Sun just breaking over the edge of Earth.
const TOP = 3, LOW = 23, MID = 13; // the letters stand 20 tall
const O = 82.5; // the middle of the eclipse
const LETTERS: [middle: number, path: string][] = [
  [9, `M2 ${TOP}V${LOW}M16 ${TOP}V${LOW}M2 ${MID}H16`],
  [31, `M25 ${TOP + 1.1}H37M25 ${MID}H35.500M25 ${LOW - 1.1}H37`],
  [51, `M46.500 ${TOP}V${LOW - 1.1}H56.500`],
  [64, `M64 ${TOP}V${LOW}`],
  // Slanted strokes run past the top and bottom, and are cut off level with the rest.
  [113, "M98.300 1L106 21L113 4.500L120 21L127.700 1"],
  [138, "M128.100 25L137.500 5L146.900 25"],
  [151, `M143 ${TOP + 1.1}H159M151 ${TOP}V${LOW}`],
  [173, "M180.500 6.600A8.900 8.900 0 1 0 180.500 19.400"],
  [195, `M188 ${TOP}V${LOW}M202 ${TOP}V${LOW}M188 ${MID}H202`],
];

/** The eclipse alone: a ring of light, thickest where the Sun is about to appear. */
export function Mark() {
  const id = useId();
  return (
    <g className="mark">
      <defs>
        <linearGradient id={id} x1="0" y1="1" x2="1" y2="0"><stop offset="0.1" stopColor="#a63c0c" /><stop offset="0.55" stopColor="#ff9d2e" /><stop offset="0.9" stopColor="#fff0c2" /></linearGradient>
      </defs>
      <path fill={`url(#${id})`} fillRule="evenodd" d="M-10.900 0a10.900 10.900 0 1 0 21.800 0a10.900 10.900 0 1 0 -21.800 0zM-9.900 0.900a8.900 8.900 0 1 1 17.800 0a8.900 8.900 0 1 1 -17.800 0z" />
      <circle cx="7" cy="-7" r="3" fill="#fff" />
    </g>
  );
}

export default function Logo({ className }: { className?: string }) {
  const level = useId();
  return (
    <svg className={`logo ${className ?? ""}`} viewBox="0 0 204 26" role="img" aria-label="Heliowatch">
      <clipPath id={level}><path d={`M0 ${TOP}H204V${LOW}H0z`} /></clipPath>
      <g fill="none" stroke="currentColor" strokeWidth="2.200" strokeMiterlimit="8" clipPath={`url(#${level})`}>
        {/* pathLength makes every letter count as 1 long, so they can all be drawn on together. */}
        {LETTERS.map(([middle, path]) => <path key={middle} d={path} pathLength={1} style={{ "--from-o": Math.abs(middle - O) } as CSSProperties} />)}
      </g>
      <g transform={`translate(${O} ${MID})`}><Mark /></g>
    </svg>
  );
}
