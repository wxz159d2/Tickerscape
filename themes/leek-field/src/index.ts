import type { SessionState } from "@tickerscape/contracts";
import { createSceneRenderer, surgeTime } from "@tickerscape/theme-sdk/webgl";
import { getLoadedPlate, preloadLeekField } from "./plate.ts";
import { LeekFieldScene, type LeekFrame } from "./scene.ts";

export { preloadLeekField };

export interface LeekFieldParams {
  growth: number;
  wind: number;
  sunlight: number;
  rain: number;
  insects: number;
}

export const DEFAULT_LEEK_PARAMS: LeekFieldParams = {
  growth: 0.5,
  wind: 0.3,
  sunlight: 0.65,
  rain: 0.15,
  insects: 0.5,
};

export interface LeekFieldRenderOptions {
  params: LeekFieldParams;
  timeSec: number;
  session: SessionState;
  frozen: boolean;
  /** 0..1 remaining intensity of the `sickle_cut` harvest sweep event. */
  cutPulse?: number;
  /** 0..1 remaining part of the `volume_surge` event. */
  surgePulse?: number;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0.5));
}

/**
 * Resolves effective parameters, locking to a neutral sunlit meadow when frozen.
 */
export function resolveLeekParams(raw: LeekFieldParams, frozen: boolean): LeekFieldParams {
  if (frozen) {
    return { growth: 0.5, wind: 0.08, sunlight: 0.65, rain: 0, insects: 0.4 };
  }
  return {
    growth: clamp01(raw.growth),
    wind: clamp01(raw.wind),
    sunlight: clamp01(raw.sunlight),
    rain: clamp01(raw.rain),
    insects: clamp01(raw.insects),
  };
}

const render = createSceneRenderer<LeekFrame>({
  name: "leek-field",
  background: "#1c241b",
  ready: () => getLoadedPlate() !== undefined,
  load: preloadLeekField,
  create(gl) {
    const plate = getLoadedPlate();
    if (!plate) throw new Error("field backdrop is not loaded");
    return new LeekFieldScene(gl, plate);
  },
});

/**
 * Renders the WebGL2 "Leek Field / Meadow Harvest" scene onto the target 2D canvas.
 */
export function renderLeekField(
  ctx: CanvasRenderingContext2D,
  options: LeekFieldRenderOptions,
): void {
  const { frozen } = options;
  const p = resolveLeekParams(options.params, frozen);
  const cut = frozen ? 0 : clamp01(options.cutPulse ?? 0);
  const calm = options.session === "closed" ? 1 : 0;
  const dim = options.session === "closed" && !frozen ? 0.85 : 1;

  render(ctx, options.timeSec, (dt) => ({
    growth: p.growth,
    wind: p.wind,
    sunlight: p.sunlight,
    rain: p.rain,
    insects: p.insects,
    surge: frozen ? -1 : surgeTime(options.surgePulse ?? 0),
    dt: frozen ? 0 : dt,
    dim,
    cut,
    calm,
    frozen,
  }));
}
