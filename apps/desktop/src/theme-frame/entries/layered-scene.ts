import type { ActiveLayerPack } from "@tickerscape/contracts";
import {
  DEFAULT_SCENE_PARAMS,
  renderLayeredScene,
  type LayerAssets,
  type RenderableLayerPack,
} from "@tickerscape/theme-layered-scene";
import { computeLayerDecodeSize } from "../layer-budget.ts";
import { startThemeFrame } from "../runner.ts";

let activeLayerPack: RenderableLayerPack | null = null;
let resolvePendingPack: ((pack: RenderableLayerPack) => void) | null = null;
let rejectPendingPack: ((err: Error) => void) | null = null;

async function decodeToSize(
  uri: string,
  targetW: number,
  targetH: number,
): Promise<CanvasImageSource> {
  const img = new Image();
  img.src = uri;
  await img.decode();
  if (targetW >= img.naturalWidth && targetH >= img.naturalHeight) {
    return img;
  }
  const off = document.createElement("canvas");
  off.width = targetW;
  off.height = targetH;
  const octx = off.getContext("2d");
  if (!octx) return img;
  octx.drawImage(img, 0, 0, targetW, targetH);
  return off;
}

async function decodeLayerPack(incoming: ActiveLayerPack): Promise<RenderableLayerPack> {
  const validEntries = Object.entries(incoming.files).filter(([, uri]) =>
    uri.startsWith("data:image/png;base64,"),
  );
  const [targetW, targetH] = computeLayerDecodeSize(
    incoming.pack.canvas.width,
    incoming.pack.canvas.height,
    validEntries.length,
    innerWidth,
    innerHeight,
    window.devicePixelRatio || 1,
  );
  const decoded: Record<string, CanvasImageSource> = {};
  for (const [name, uri] of validEntries) {
    decoded[name] = await decodeToSize(uri, targetW, targetH);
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
        window.parent.postMessage({ type: "tickerscape:layer-pack-error" }, "*");
        const error = err instanceof Error ? err : new Error(String(err));
        rejectPendingPack?.(error);
        resolvePendingPack = null;
        rejectPendingPack = null;
      });
  }
});

void startThemeFrame({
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
});
