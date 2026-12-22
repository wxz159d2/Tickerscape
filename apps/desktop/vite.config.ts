import { svelte } from "@sveltejs/vite-plugin-svelte";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
const page = (name: string) => fileURLToPath(new URL(name, import.meta.url));
const localesDir = fileURLToPath(new URL("../../locales", import.meta.url));

export default defineConfig({
  plugins: [svelte()],
  clearScreen: false,
  server: {
    port: 5173,
    strictPort: true,
    fs: {
      allow: [repoRoot],
    },
  },
  resolve: {
    alias: {
      "@locales": localesDir,
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2022",
    rollupOptions: {
      input: [page("./index.html"), page("./wallpaper.html"), page("./peek.html")],
    },
  },
});
