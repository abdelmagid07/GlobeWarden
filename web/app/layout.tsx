import type { Metadata, Viewport } from "next";
import { Archivo } from "next/font/google";
import "maplibre-gl/dist/maplibre-gl.css";
import "./globals.css";

const archivo = Archivo({ subsets: ["latin"], axes: ["wdth"] });

export const metadata: Metadata = {
  title: "GlobeWarden",
  description: "A live globe of earthquakes, storms, wildfires and floods that remembers how every report changed.",
};
export const viewport: Viewport = { themeColor: "#0c0c0d" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en" className={archivo.className}><body>{children}</body></html>;
}
