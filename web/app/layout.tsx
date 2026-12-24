import type { Metadata, Viewport } from "next";
import "maplibre-gl/dist/maplibre-gl.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "GlobeWarden",
  description: "A live globe of earthquakes, storms, wildfires and floods that remembers how every report changed.",
};
export const viewport: Viewport = { themeColor: "#05070d" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
