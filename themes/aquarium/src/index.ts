import type { SessionState } from "@tickerscape/contracts";
import { createSceneRenderer, surgeTime } from "@tickerscape/theme-sdk/webgl";
import { currentPlate, loadPlate } from "./plate.ts";
import { AquariumScene, type AquariumFrame } from "./scene.ts";

export interface AquariumParams {
  activity: number;
  buoyancy: number;
  bubbles: number;
  clarity: number;
  school: number;
}

export const DEFAULT_AQUARIUM_PARAMS: AquariumParams = {
  activity: 0.45,
  buoyancy: 0.5,
  bubbles: 0.35,
  clarity: 0.7,
  school: 0.5,
};

export interface AquariumRenderOptions {
  params: AquariumParams;
  timeSec: number;
  session: SessionState;
  frozen: boolean;
  /** 0..1 remaining intensity of `feeding_frenzy` event. */
  feedPulse?: number;
  /** 0..1 remaining part of the `volume_surge` event. */
  surgePulse?: number;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0.5));
}

/**
 * Resolves effective parameters, locking immediately to a calm neutral mid-depth
 * scene when frozen (Boss Key) with zero market cues.
 */
export function resolveAquariumParams(raw: AquariumParams, frozen: boolean): AquariumParams {
  if (frozen) {
    return { activity: 0.12, buoyancy: 0.5, bubbles: 0.18, clarity: 0.65, school: 0.4 };
  }
  return {
    activity: clamp01(raw.activity),
    buoyancy: clamp01(raw.buoyancy),
    bubbles: clamp01(raw.bubbles),
    clarity: clamp01(raw.clarity),
    school: clamp01(raw.school),
  };
}

/** Loads the deep reef plate so the first rendered frame is ready immediately. */
export async function preloadAquarium(): Promise<void> {
  await loadPlate();
}

const render = createSceneRenderer<AquariumFrame>({
  name: "aquarium",
  background: "#051420",
  ready: () => currentPlate() !== undefined,
  load: loadPlate,
  create: (gl) => {
    const plate = currentPlate();
    if (!plate) throw new Error("aquarium reef plate not loaded");
    return new AquariumScene(gl, plate);
  },
});

export function renderAquarium(
  ctx: CanvasRenderingContext2D,
  options: AquariumRenderOptions,
): void {
  const { frozen, session } = options;
  const params = resolveAquariumParams(options.params, frozen);
  const calm = session === "closed" ? 1 : 0;
  render(ctx, options.timeSec, (dt) => ({
    ...params,
    dt: frozen ? 0 : dt,
    feed: frozen ? 0 : clamp01(options.feedPulse ?? 0),
    surge: frozen ? -1 : surgeTime(options.surgePulse ?? 0),
    calm,
    frozen,
  }));
}
