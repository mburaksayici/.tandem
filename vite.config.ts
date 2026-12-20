import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

export default defineConfig({
  plugins: [react()],
  root: ".",
  resolve: { alias: { "@shared": fileURLToPath(new URL("./src/shared", import.meta.url)) } },
  server: { port: 5173, strictPort: true },
  optimizeDeps: { entries: ["index.html"] }, // never crawl refs/ or spikes/
  build: { outDir: "dist" },
  clearScreen: false,
});
