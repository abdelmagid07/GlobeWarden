import type { Metadata } from "next";
import ScorecardPage from "@/components/ScorecardPage";

export const metadata: Metadata = {
  title: "How good are solar storm forecasts? | Heliowatch",
  description: "Every NASA forecast of a solar eruption reaching Earth since 2023, checked against what happened.",
};

export default function Page() {
  return <ScorecardPage />;
}
