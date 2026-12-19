import type { SessionState } from "@tickerscape/contracts";
import { createSceneRenderer } from "@tickerscape/theme-sdk/webgl";
import { currentPlate, loadPlate } from "./plate.ts";
import { StarryLakeScene, type StarryLakeFrame } from "./scene.ts";

export { coverFit, LANDMARKS, BOAT_UV_BOX } from "./plate.ts";
export { SkySimulation, MAX_METEORS } from "./sky.ts";

/**
 * Multi-layer painting split (per docs/conventions/layer-extraction.md & ADR 0019):
 * - `lake-plate.webp`: 2560x1440 RGB background plate (foreground left/right pines,
 *   lower-right reeds, and rowboat inpainted out).
 * - `pines-left.webp` & `pines-right.webp`: tight-cropped, edge-padded RGBA foreground
 *   pine layers drawn into `upperTarget` over storm clouds & valley mist (and live-reflected).
 * - `reeds-right.webp`: tight-cropped, edge-padded RGBA foreground reeds drawn over lake & mist.
 * - `boat.webp`: live bobbing & rolling wooden rowboat sprite.
 * - `masks.webp`: 2560x1440 lossless RGB packed masks aligned to `lake-plate.webp`:
 *     - R: sky (extended seamlessly behind removed left & right pine crowns).
 *     - G: open lake water (extended seamlessly behind removed bottom-right reeds).
 *     - B: unused (0); pine & reed sway now run via root-pinned MeshGrid deformation.
 */
export interface StarryLakeParams {
  clarity: number;
  waves: number;
  starlight: number;
  mist: number;
}

export const DEFAULT_STARRY_LAKE_PARAMS: StarryLakeParams = {
  clarity: 0.55,
  waves: 0.35,
  starlight: 0.6,
  mist: 0.25,
};

export interface StarryLakeRenderOptions {
  params: StarryLakeParams;
  timeSec: number;
  session: SessionState;
  frozen: boolean;
  /** 0..1 remaining intensity of the `meteor_shower` event. */
  meteorShowerPulse?: number;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0.5));
}

export function resolveStarryLakeParams(
  raw: StarryLakeParams,
  frozen: boolean,
): StarryLakeParams {
  if (frozen) {
    return { clarity: 0.55, waves: 0.25, starlight: 0.55, mist: 0.2 };
  }
  return {
    clarity: clamp01(raw.clarity),
    waves: clamp01(raw.waves),
    starlight: clamp01(raw.starlight),
    mist: clamp01(raw.mist),
  };
}

export async function preloadStarryLake(): Promise<void> {
  await loadPlate();
}

const render = createSceneRenderer<StarryLakeFrame>({
  name: "starry-lake",
  background: "#070c18",
  ready: () => currentPlate() !== undefined,
  load: loadPlate,
  create(gl) {
    const plate = currentPlate();
    if (!plate) throw new Error("starry-lake artwork is not loaded");
    return new StarryLakeScene(gl, plate);
  },
});

export function renderStarryLake(
  ctx: CanvasRenderingContext2D,
  options: StarryLakeRenderOptions,
): void {
  const { frozen, session } = options;
  const p = resolveStarryLakeParams(options.params, frozen);
  const calm = session === "closed" ? 1 : 0;
  render(ctx, options.timeSec, (dt) => ({
    dt: frozen ? 0 : dt,
    clarity: p.clarity,
    waves: p.waves,
    starlight: p.starlight,
    mist: p.mist,
    calm,
    frozen,
    meteorShower: frozen ? 0 : clamp01(options.meteorShowerPulse ?? 0),
  }));
}
