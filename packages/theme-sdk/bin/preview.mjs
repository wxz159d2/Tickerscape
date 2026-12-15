import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "../../..");
const previewRoot = resolve(__dirname, "../preview");

const rawArgs = process.argv.slice(2);
let port = 4174;
let themeArg = "packages/theme-sdk/templates/starter";

for (let i = 0; i < rawArgs.length; i += 1) {
  const arg = rawArgs[i];
  if (arg === "--port" && rawArgs[i + 1]) {
    port = Number(rawArgs[i + 1]);
    i += 1;
  } else if (arg && !arg.startsWith("-")) {
    themeArg = arg;
  }
}

const themeDir = resolve(process.cwd(), themeArg);
const manifestPath = resolve(themeDir, "manifest.json");
const entryTs = resolve(themeDir, "src/index.ts");

if (!existsSync(manifestPath)) {
  console.error(`[theme:preview] Missing manifest.json at ${manifestPath}`);
  process.exit(1);
}
if (!existsSync(entryTs)) {
  console.error(`[theme:preview] Missing src/index.ts at ${entryTs}`);
  process.exit(1);
}

const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));

const previewLocales = {};
for (const code of ["en", "zh-TW", "zh-CN", "ja", "ko"]) {
  const locPath = resolve(repoRoot, "locales", code, "preview.json");
  if (existsSync(locPath)) {
    previewLocales[code] = JSON.parse(readFileSync(locPath, "utf8"));
  }
}

// Load Vite from the existing workspace (no new third-party packages required).
const viteEntry = resolve(repoRoot, "apps/desktop/node_modules/vite/dist/node/index.js");
const vite = await import(pathToFileURL(viteEntry).href);

const virtualId = "\0tickerscape-guest-entry";
const themeEntryUrl = entryTs.replace(/\\/g, "/");
const sdkEntryUrl = resolve(repoRoot, "packages/theme-sdk/src/index.ts").replace(/\\/g, "/");

const guestSource = `
import * as ThemeMod from ${JSON.stringify(themeEntryUrl)};
import { connectTheme } from ${JSON.stringify(sdkEntryUrl)};

async function bootGuest() {
  const canvas = document.querySelector("canvas");
  if (!canvas) return;

  // Optional preload (e.g. city-night plate assets)
  for (const [k, v] of Object.entries(ThemeMod)) {
    if (k.startsWith("preload") && typeof v === "function") {
      await v();
    }
  }

  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) return;

  let timeSec = 0;
  let pulse = 0;
  let demoPack = null;

  if (typeof ThemeMod.createDemoLayerPack === "function") {
    demoPack = ThemeMod.createDemoLayerPack(960, 540);
  }

  // Locate render function and default params
  const renderFn = Object.entries(ThemeMod).find(
    ([k, v]) => k.startsWith("render") && typeof v === "function",
  )?.[1];
  const defaultParams =
    Object.entries(ThemeMod).find(([k, v]) => k.startsWith("DEFAULT_") && v && typeof v === "object")?.[1] || {};

  const resize = () => {
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(window.innerWidth * scale));
    const h = Math.max(1, Math.round(window.innerHeight * scale));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
  };

  connectTheme({
    tauSeconds: 0.6,
    onEvent() {
      pulse = 1;
    },
    onFreeze() {
      pulse = 0;
    },
    onFrame({ dtSeconds, params, session, frozen }) {
      resize();
      const dt = Math.min(0.1, dtSeconds);
      timeSec += dt;
      if (demoPack && typeof ThemeMod.renderLayeredScene === "function") {
        ThemeMod.renderLayeredScene(
          ctx,
          demoPack,
          { mood: 0.5, energy: 0.45, wind: 0.35, light: 0.65, weather: 0.2, calm: 0.1, ...params },
          timeSec,
          { x: 0, y: 0 },
          frozen,
        );
      } else if (typeof renderFn === "function") {
        const merged = { ...defaultParams, ...params };
        renderFn(ctx, {
          params: merged,
          timeSec,
          session,
          frozen,
          cutPulse: pulse,
          fireworksPulse: pulse,
          feedPulse: pulse,
          bloomPulse: pulse,
          pulse,
        });
      }
      pulse = Math.max(0, pulse - dt * 0.5);
    },
  });
}

void bootGuest();
`;

// Build the guest IIFE bundle in memory so it runs inside <iframe sandbox="allow-scripts"> without CORS.
const buildOut = await vite.build({
  root: repoRoot,
  logLevel: "silent",
  configFile: false,
  plugins: [
    {
      name: "tickerscape-guest-virtual",
      resolveId(id) {
        if (id === virtualId) return virtualId;
        return null;
      },
      load(id) {
        if (id === virtualId) return guestSource;
        return null;
      },
    },
  ],
  build: {
    write: false,
    assetsInlineLimit: 100 * 1024 * 1024,
    rollupOptions: {
      input: virtualId,
      output: {
        format: "iife",
        inlineDynamicImports: true,
      },
    },
  },
});

const outputBundle = Array.isArray(buildOut) ? buildOut[0] : buildOut;
const chunk = outputBundle.output.find((o) => o.type === "chunk");
const safeScript = chunk.code.replace(/<\/script>/gi, "<\\/script>");

const guestHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; img-src data: blob:; style-src 'unsafe-inline'; connect-src 'none'" />
<style>html,body,canvas{margin:0;width:100%;height:100%;display:block;overflow:hidden;background:#05080b;}</style>
</head>
<body>
<canvas></canvas>
<script>${safeScript}</script>
</body>
</html>`;

const server = await vite.createServer({
  root: previewRoot,
  configFile: false,
  server: {
    host: "127.0.0.1",
    port,
    strictPort: true,
    fs: { allow: [repoRoot] },
  },
  plugins: [
    {
      name: "tickerscape-preview-endpoints",
      configureServer(srv) {
        srv.middlewares.use((req, res, next) => {
          if (req.url === "/__tickerscape/manifest.json") {
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            res.end(JSON.stringify(manifest));
            return;
          }
          if (req.url === "/__tickerscape/locales.json") {
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            res.end(JSON.stringify(previewLocales));
            return;
          }
          if (req.url === "/__tickerscape/guest.html") {
            res.setHeader("Content-Type", "text/html; charset=utf-8");
            res.end(guestHtml);
            return;
          }
          next();
        });
      },
    },
  ],
});

await server.listen();
console.log(`[theme:preview] Theme "${manifest.id}" (${themeArg}) ready at http://127.0.0.1:${port}/`);
