import type { Metadata, Viewport } from "next";
import { IBM_Plex_Sans } from "next/font/google";
import "maplibre-gl/dist/maplibre-gl.css";
import "./globals.css";

const plex = IBM_Plex_Sans({ subsets: ["latin"], weight: ["400", "500", "600"] });

export const metadata: Metadata = {
  title: "Heliowatch",
  description: "Live hazards on Earth and heading for it: earthquakes, storms, solar eruptions and asteroids, with every revision kept.",
};
export const viewport: Viewport = { themeColor: "#000000" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en" className={plex.className}><body>{children}</body></html>;
}
