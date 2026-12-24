import type { NextConfig } from "next";

// The address is fixed when the site is built, so a missing one must stop the build.
if (process.env.VERCEL && !process.env.API_URL) throw new Error("Set API_URL to the address of the API");
const api = process.env.API_URL ?? "http://127.0.0.1:8000";

const config: NextConfig = {
  // The browser only talks to this site, which passes /api on to FastAPI. No CORS needed.
  rewrites: async () => [{ source: "/api/:path*", destination: `${api}/api/:path*` }],
};

export default config;
