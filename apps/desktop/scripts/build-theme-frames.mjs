// Builds the tiny theme-frame.js loader plus one isolated IIFE bundle per theme
// under apps/desktop/public/themes/<id>.js (W08h Step 0).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const desktopDir = fileURLToPath(new URL("..", import.meta.url));
const publicDir = path.join(desktopDir, "public");
const themesOutDir = path.join(publicDir, "themes");
const entriesDir = path.join(desktopDir, "src/theme-frame/entries");

const entryFiles = fs
  .readdirSync(entriesDir)
  .filter((f) => f.endsWith(".ts"))
  .sort();

fs.rmSync(themesOutDir, { recursive: true, force: true });
fs.mkdirSync(themesOutDir, { recursive: true });

const buildVersion = String(Date.now());

// 1. Tiny loader script -> public/theme-frame.js
await build({
  configFile: false,
  root: desktopDir,
  publicDir: false,
  logLevel: "warn",
  define: {
    __THEME_FRAME_BUILD__: JSON.stringify(buildVersion),
  },
  build: {
    outDir: publicDir,
    emptyOutDir: false,
    target: "es2022",
    lib: {
      entry: path.join(desktopDir, "src/theme-frame/loader.ts"),
      name: "TickerscapeThemeLoader",
      formats: ["iife"],
      fileName: () => "theme-frame.js",
    },
  },
});

const summary = [
  {
    name: "theme-frame.js (loader)",
    bytes: fs.statSync(path.join(publicDir, "theme-frame.js")).size,
  },
];

// 2. One isolated IIFE bundle per theme -> public/themes/<id>.js
for (const file of entryFiles) {
  const id = file.replace(/\.ts$/, "");
  await build({
    configFile: false,
    root: desktopDir,
    publicDir: false,
    logLevel: "warn",
    build: {
      outDir: themesOutDir,
      emptyOutDir: false,
      target: "es2022",
      lib: {
        entry: path.join(entriesDir, file),
        name: `TickerscapeTheme_${id.replace(/[^a-zA-Z0-9]/g, "_")}`,
        formats: ["iife"],
        fileName: () => `${id}.js`,
      },
    },
  });
  summary.push({
    name: `themes/${id}.js`,
    bytes: fs.statSync(path.join(themesOutDir, `${id}.js`)).size,
  });
}

console.log("[theme-frame] built split bundles:");
for (const item of summary) {
  console.log(`  - ${item.name.padEnd(28)} ${(item.bytes / 1024).toFixed(2)} kB`);
}
