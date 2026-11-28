import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// run.ps1 -Dev -Port N exports VITE_BACKEND_PORT so the proxy targets the backend it just launched.
// Read through globalThis so this config type-checks without @types/node.
const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
const backendPort = env?.VITE_BACKEND_PORT || "8000";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: { "/api": `http://127.0.0.1:${backendPort}` },
  },
  build: {
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      output: {
        manualChunks: {
          three: ["three"],
          recharts: ["recharts"],
          motion: ["framer-motion"],
        },
      },
    },
  },
});
