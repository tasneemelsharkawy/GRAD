import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
// @ts-expect-error plain JavaScript, so that Node can also run it on its own
import { securityHeaders } from "./scripts/security-headers.mjs";

declare const process: { env: Record<string, string | undefined> };
// Another address is only needed by the browser tests, which start their own API.
const proxy = { "/api": { target: process.env.API_PROXY || "http://localhost:3000", changeOrigin: true } };

export default defineConfig({
  plugins: [react()],
  server: { proxy },
  // The built site with the headers it needs in production (scripts/security-headers.mjs).
  preview: { proxy, headers: securityHeaders() },
  // The only large chunk is Three.js (~136 kB gzipped), and it is loaded lazily on Learn More.
  build: { chunkSizeWarningLimit: 600 },
});
