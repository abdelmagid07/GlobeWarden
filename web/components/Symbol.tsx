import { HAZARDS, type Hazard } from "@/lib/hazards";

export default function Symbol({ hazard, size = 16 }: { hazard: Hazard; size?: number }) {
  return (
    <svg className="symbol" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <path d={HAZARDS[hazard].path} fill={HAZARDS[hazard].color} />
    </svg>
  );
}
