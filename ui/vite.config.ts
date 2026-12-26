import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  plugins: [react()],
  server: { port: 1420, strictPort: true },
  // Safari 16.4 is what macOS 13 has; Windows updates its web view by itself.
  build: { outDir: "../dist-ui", emptyOutDir: true, target: ["chrome120", "safari16.4"], assetsInlineLimit: 0 },
});
