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
  createDemoLayerPack,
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

let activeLayerPack: RenderableLayerPack | null = null;

async function decodeDataUri(uri: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = uri;
  await img.decode();
  return img;
}

async function decodeLayerPack(incoming: ActiveLayerPack): Promise<RenderableLayerPack> {
  const decoded: Record<string, HTMLImageElement> = {};
  await Promise.all(
    Object.entries(incoming.files).map(async ([name, uri]) => {
      if (uri.startsWith("data:image/png;base64,")) {
        decoded[name] = await decodeDataUri(uri);
      }
    }),
  );
  const assets: Record<string, LayerAssets> = {};
  for (const layer of incoming.pack.layers) {
    const base = decoded[layer.file];
    if (!base) continue;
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
  return { pack: incoming.pack, assets };
}

window.addEventListener("message", (event: MessageEvent<unknown>) => {
  const data = event.data as { type?: string; payload?: ActiveLayerPack } | null;
  if (data?.type === "tickerscape:layer-pack" && data.payload) {
    void decodeLayerPack(data.payload)
      .then((renderable) => {
        activeLayerPack = renderable;
      })
      .catch((err) => {
        console.error("theme-frame: failed to decode layer pack", err);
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
    preload: async () => {
      if (!activeLayerPack) {
        activeLayerPack = createDemoLayerPack();
      }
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
