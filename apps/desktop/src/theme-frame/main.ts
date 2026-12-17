// Runs one built-in theme inside the sandboxed iframe. Built as a classic
// script (vite.theme-frame.config.ts): module scripts need CORS, which an
// opaque origin does not have.
import type { ActiveLayerPack, SessionState } from "@tickerscape/contracts";
import {
  DEFAULT_AQUARIUM_PARAMS,
  preloadAquarium,
  renderAquarium,
} from "@tickerscape/theme-aquarium";
import {
  DEFAULT_CITY_PARAMS,
  preloadCityNight,
  renderCityNight,
} from "@tickerscape/theme-city-night";
import { DEFAULT_INK_PARAMS, renderInkFlow } from "@tickerscape/theme-ink-flow";
import {
  DEFAULT_SCENE_PARAMS,
  renderLayeredScene,
  type LayerAssets,
  type RenderableLayerPack,
} from "@tickerscape/theme-layered-scene";
import {
  DEFAULT_LEEK_PARAMS,
  preloadLeekField,
  renderLeekField,
} from "@tickerscape/theme-leek-field";
import { connectTheme } from "@tickerscape/theme-sdk";
import { canvasSize, QualityGovernor } from "./quality.ts";

interface Picture {
  params: Record<string, number>;
  timeSec: number;
  session: SessionState;
  frozen: boolean;
  /** 1 when the event starts, 0 when it is over. */
  pulse: number;
}

interface BuiltinTheme {
  eventSeconds: number;
  /** Runs before the theme reports ready. */
  preload?(): Promise<void>;
  draw(ctx: CanvasRenderingContext2D, picture: Picture): void;
}

/** Upper bound on total decoded RGBA bytes across all layers/variants in one window. */
const MAX_DECODED_BYTES = 256 * 1024 * 1024;

let activeLayerPack: RenderableLayerPack | null = null;
let resolvePendingPack: ((pack: RenderableLayerPack) => void) | null = null;
let rejectPendingPack: ((err: Error) => void) | null = null;

function targetDimensions(srcW: number, srcH: number): [number, number] {
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  const maxW = Math.max(Math.ceil(innerWidth * dpr), 1920);
  const maxH = Math.max(Math.ceil(innerHeight * dpr), 1080);
  const scale = Math.min(1, maxW / Math.max(1, srcW), maxH / Math.max(1, srcH));
  return [Math.max(1, Math.round(srcW * scale)), Math.max(1, Math.round(srcH * scale))];
}

async function decodeDownscaledPng(
  uri: string,
  budget: { usedBytes: number },
): Promise<CanvasImageSource> {
  const img = new Image();
  img.src = uri;
  await img.decode();
  const [tw, th] = targetDimensions(img.naturalWidth, img.naturalHeight);
  const needed = tw * th * 4;
  if (budget.usedBytes + needed > MAX_DECODED_BYTES) {
    throw new Error("layer pack exceeds decoded memory budget");
  }
  budget.usedBytes += needed;
  if (tw === img.naturalWidth && th === img.naturalHeight) {
    return img;
  }
  const off = document.createElement("canvas");
  off.width = tw;
  off.height = th;
  const octx = off.getContext("2d");
  if (!octx) return img;
  octx.drawImage(img, 0, 0, tw, th);
  return off;
}

async function decodeLayerPack(incoming: ActiveLayerPack): Promise<RenderableLayerPack> {
  const budget = { usedBytes: 0 };
  const decoded: Record<string, CanvasImageSource> = {};
  for (const [name, uri] of Object.entries(incoming.files)) {
    if (!uri.startsWith("data:image/png;base64,")) continue;
    decoded[name] = await decodeDownscaledPng(uri, budget);
  }
  const assets: Record<string, LayerAssets> = {};
  for (const layer of incoming.pack.layers) {
    const base = decoded[layer.file];
    if (!base) {
      throw new Error(`missing decoded base layer ${layer.file}`);
    }
    const entry: LayerAssets = { base };
    if (layer.variants?.up && decoded[layer.variants.up]) {
      entry.up = decoded[layer.variants.up];
    }
    if (layer.variants?.down && decoded[layer.variants.down]) {
      entry.down = decoded[layer.variants.down];
    }
    if (layer.weight && decoded[layer.weight]) {
      entry.weight = decoded[layer.weight];
    }
    assets[layer.id] = entry;
  }
  if (Object.keys(assets).length === 0) {
    throw new Error("layer pack has no renderable layers");
  }
  return { pack: incoming.pack, assets };
}

function waitForLayerPack(): Promise<RenderableLayerPack> {
  if (activeLayerPack) return Promise.resolve(activeLayerPack);
  return new Promise((resolve, reject) => {
    resolvePendingPack = resolve;
    rejectPendingPack = reject;
  });
}

window.addEventListener("message", (event: MessageEvent<unknown>) => {
  if (event.source !== window.parent) return;
  const data = event.data as { type?: string; payload?: ActiveLayerPack } | null;
  if (data?.type === "tickerscape:layer-pack" && data.payload) {
    void decodeLayerPack(data.payload)
      .then((renderable) => {
        activeLayerPack = renderable;
        resolvePendingPack?.(renderable);
        resolvePendingPack = null;
        rejectPendingPack = null;
      })
      .catch((err) => {
        console.error("theme-frame: failed to decode layer pack", err);
        const error = err instanceof Error ? err : new Error(String(err));
        rejectPendingPack?.(error);
        resolvePendingPack = null;
        rejectPendingPack = null;
      });
  }
});

const THEMES: Record<string, BuiltinTheme> = {
  "leek-field": {
    eventSeconds: 1.4,
    preload: preloadLeekField,
    draw: (ctx, { params, pulse, ...rest }) =>
      renderLeekField(ctx, {
        ...rest,
        params: { ...DEFAULT_LEEK_PARAMS, ...params },
        cutPulse: pulse,
      }),
  },
  "city-night": {
    eventSeconds: 6,
    preload: preloadCityNight,
    draw: (ctx, { params, pulse, ...rest }) =>
      renderCityNight(ctx, {
        ...rest,
        params: { ...DEFAULT_CITY_PARAMS, ...params },
        fireworksPulse: pulse,
      }),
  },
  aquarium: {
    eventSeconds: 1.4,
    preload: preloadAquarium,
    draw: (ctx, { params, pulse, ...rest }) =>
      renderAquarium(ctx, {
        ...rest,
        params: { ...DEFAULT_AQUARIUM_PARAMS, ...params },
        feedPulse: pulse,
      }),
  },
  "ink-flow": {
    eventSeconds: 2,
    draw: (ctx, { params, pulse, ...rest }) =>
      renderInkFlow(ctx, {
        ...rest,
        params: { ...DEFAULT_INK_PARAMS, ...params },
        bloomPulse: pulse,
      }),
  },
  "layered-scene": {
    eventSeconds: 1.5,
    // Wait until the parent window delivers and we decode the real layer pack
    // before reporting `ready`; never flash or fall back to the demo pack.
    preload: async () => {
      await waitForLayerPack();
    },
    draw: (ctx, { params, timeSec, frozen }) => {
      if (!activeLayerPack) return;
      renderLayeredScene(
        ctx,
        activeLayerPack,
        { ...DEFAULT_SCENE_PARAMS, ...params },
        timeSec,
        { x: 0, y: 0 },
        frozen,
      );
    },
  },
};

async function start(theme: BuiltinTheme, canvas: HTMLCanvasElement): Promise<void> {
  await theme.preload?.();
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw new Error("canvas is not available");
  const quality = new QualityGovernor();
  let timeSec = 0;
  let pulse = 0;

  const resize = () => {
    const [w, h] = canvasSize(innerWidth, innerHeight, devicePixelRatio, quality.scale);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
  };

  connectTheme({
    // Frames arrive once a second; glide over a little longer than that.
    tauSeconds: 1.5,
    onEvent: () => {
      pulse = 1;
    },
    onFreeze: () => {
      pulse = 0;
    },
    onFrame: ({ dtSeconds, targetFps, params, session, frozen }) => {
      quality.record(dtSeconds, targetFps);
      resize();
      const dt = Math.min(0.1, dtSeconds); // no jump after a pause
      timeSec += dt;
      theme.draw(ctx, { params, timeSec, session, frozen, pulse });
      pulse = Math.max(0, pulse - dt / theme.eventSeconds);
    },
  });
}

const theme = THEMES[new URLSearchParams(location.search).get("theme") ?? ""];
const canvas = document.querySelector("canvas");
if (theme && canvas) void start(theme, canvas);
else console.error("theme-frame: unknown theme");
