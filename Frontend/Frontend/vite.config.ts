import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api": {
        target: "http://localhost:3000",
        changeOrigin: true,
      },
    },
  },
  // The only large chunk is Three.js (~136 kB gzipped), and it is loaded lazily on Learn More.
  build: { chunkSizeWarningLimit: 600 },
});
