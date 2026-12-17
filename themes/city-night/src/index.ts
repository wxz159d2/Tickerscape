import type { SessionState } from "@tickerscape/contracts";
import { createSceneRenderer } from "@tickerscape/theme-sdk/webgl";
import { currentPlate, loadPlate } from "./plate.ts";
import { RainWindowScene, type SceneFrame } from "./scene.ts";

export interface CityNightParams {
  lights: number;
  traffic: number;
  skyGlow: number;
  fog: number;
}

export const DEFAULT_CITY_PARAMS: CityNightParams = {
  lights: 0.55,
  traffic: 0.4,
  skyGlow: 0.5,
  fog: 0.2,
};

export interface CityNightRenderOptions {
  params: CityNightParams;
  timeSec: number;
  session: SessionState;
  frozen: boolean;
  /** 0..1 remaining intensity of the `fireworks` event. */
  fireworksPulse?: number;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0.5));
}

export function resolveCityParams(raw: CityNightParams, frozen: boolean): CityNightParams {
  if (frozen) {
    return { lights: 0.5, traffic: 0, skyGlow: 0.45, fog: 0.12 };
  }
  return {
    lights: clamp01(raw.lights),
    traffic: clamp01(raw.traffic),
    skyGlow: clamp01(raw.skyGlow),
    fog: clamp01(raw.fog),
  };
}

/** Rain comes mostly from a cold sky; `fog` adds to it. */
export function rainAmount(p: CityNightParams): number {
  return clamp01((1 - p.skyGlow) * 0.8 + p.fog * 0.45);
}

/** Loads the pictures ahead of time, so the first frame is already complete. */
export async function preloadCityNight(): Promise<void> {
  await loadPlate();
}

const render = createSceneRenderer<SceneFrame>({
  name: "city-night",
  background: "#0b1022",
  ready: () => currentPlate() !== undefined,
  load: loadPlate,
  create(gl) {
    const plate = currentPlate();
    if (!plate) throw new Error("pictures are not loaded");
    return new RainWindowScene(gl, plate);
  },
});

/** Draws the rainy window into a 2D canvas, so previews and wallpapers share one path. */
export function renderCityNight(
  ctx: CanvasRenderingContext2D,
  options: CityNightRenderOptions,
): void {
  const { frozen } = options;
  const p = resolveCityParams(options.params, frozen);
  render(ctx, options.timeSec, (dt) => ({
    dt: frozen ? 0 : dt,
    lights: p.lights,
    traffic: p.traffic,
    warmth: p.skyGlow,
    rain: rainAmount(p),
    fireworks: frozen ? 0 : clamp01(options.fireworksPulse ?? 0),
  }));
}
