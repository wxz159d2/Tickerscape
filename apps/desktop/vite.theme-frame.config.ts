import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const path = (p: string) => fileURLToPath(new URL(p, import.meta.url));

// Builds the script of the sandboxed theme iframe into public/, where both the
// dev server and the main build pick it up.
export default defineConfig({
  publicDir: false,
  build: {
    outDir: path("./public"),
    emptyOutDir: false,
    target: "es2022",
    lib: {
      entry: path("./src/theme-frame/main.ts"),
      name: "TickerscapeThemeFrame",
      formats: ["iife"],
      fileName: () => "theme-frame.js",
    },
  },
});
