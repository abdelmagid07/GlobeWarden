import { HAZARDS, type Hazard } from "@/lib/hazards";

type Props = { hazard: Hazard; color?: string; size?: number };

export default function Symbol({ hazard, color = HAZARDS[hazard]?.color, size = 13 }: Props) {
  return (
    <svg className="symbol" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <path d={HAZARDS[hazard]?.path} fill={color} />
    </svg>
  );
}
