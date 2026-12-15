import type { SessionState } from "@tickerscape/contracts";
import { drawStarterScene } from "./scene.ts";

export interface StarterParams {
  warmth: number;
  activity: number;
  brightness: number;
  mist: number;
}

export const DEFAULT_STARTER_PARAMS: StarterParams = {
  warmth: 0.5,
  activity: 0.35,
  brightness: 0.55,
  mist: 0.2,
};

export interface StarterRenderOptions {
  params: StarterParams;
  timeSec: number;
  session: SessionState;
  frozen: boolean;
  /** 0..1 remaining intensity of the `pulse` event. */
  pulse?: number;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0.5));
}

/**
 * Resolves effective parameters, locking immediately to a neutral calm frame when frozen.
 */
export function resolveStarterParams(raw: StarterParams, frozen: boolean): StarterParams {
  if (frozen) {
    return { warmth: 0.5, activity: 0.05, brightness: 0.45, mist: 0.12 };
  }
  return {
    warmth: clamp01(raw.warmth),
    activity: clamp01(raw.activity),
    brightness: clamp01(raw.brightness),
    mist: clamp01(raw.mist),
  };
}

/**
 * Renders one frame of the starter theme into a 2D canvas.
 */
export function renderStarter(
  ctx: CanvasRenderingContext2D,
  options: StarterRenderOptions,
): void {
  const params = resolveStarterParams(options.params, options.frozen);
  drawStarterScene(ctx, {
    ...params,
    timeSec: options.frozen ? 0 : options.timeSec,
    session: options.frozen ? "open" : options.session,
    pulse: options.frozen ? 0 : clamp01(options.pulse ?? 0),
  });
}
