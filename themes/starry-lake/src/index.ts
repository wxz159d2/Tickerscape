import type { SessionState } from "@tickerscape/contracts";
import { createSceneRenderer } from "@tickerscape/theme-sdk/webgl";
import { currentPlate, loadPlate } from "./plate.ts";
import { StarryLakeScene, type StarryLakeFrame } from "./scene.ts";

export { coverFit, LANDMARKS, BOAT_UV_BOX } from "./plate.ts";
export { SkySimulation, MAX_METEORS } from "./sky.ts";

export interface StarryLakeParams {
  clarity: number;
  waves: number;
  starlight: number;
  mist: number;
  meteors: number;
}

export const DEFAULT_STARRY_LAKE_PARAMS: StarryLakeParams = {
  clarity: 0.55,
  waves: 0.35,
  starlight: 0.6,
  mist: 0.25,
  meteors: 0.5,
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

export function resolveStarryLakeParams(raw: StarryLakeParams, frozen: boolean): StarryLakeParams {
  if (frozen) {
    return { clarity: 0.55, waves: 0.25, starlight: 0.55, mist: 0.2, meteors: 0.5 };
  }
  return {
    clarity: clamp01(raw.clarity),
    waves: clamp01(raw.waves),
    starlight: clamp01(raw.starlight),
    mist: clamp01(raw.mist),
    meteors: clamp01(raw.meteors),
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
    meteors: p.meteors,
    calm,
    frozen,
    meteorShower: frozen ? 0 : clamp01(options.meteorShowerPulse ?? 0),
  }));
}
