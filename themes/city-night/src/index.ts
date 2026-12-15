import type { SessionState } from "@tickerscape/contracts";
import { currentPlate, loadPlate } from "./plate.ts";
import { RainWindowScene } from "./scene.ts";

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

interface View {
  canvas: HTMLCanvasElement;
  gl: WebGL2RenderingContext;
  scene: RainWindowScene;
  lastTime: number;
}

/** One WebGL view per target canvas; "unsupported" means WebGL2 cannot run here. */
const views = new WeakMap<HTMLCanvasElement, View | "unsupported">();

function viewFor(target: HTMLCanvasElement, timeSec: number): View | null {
  const existing = views.get(target);
  if (existing === "unsupported") return null;
  if (existing) {
    const { canvas, gl } = existing;
    const fits = canvas.width === target.width && canvas.height === target.height;
    if (fits && !gl.isContextLost()) return existing;
    views.delete(target);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  }

  const plate = currentPlate();
  if (!plate) return null; // still loading
  const canvas = document.createElement("canvas");
  canvas.width = target.width;
  canvas.height = target.height;
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false });
  try {
    if (!gl) throw new Error("WebGL2 is not available");
    const view = { canvas, gl, scene: new RainWindowScene(gl, plate), lastTime: timeSec };
    views.set(target, view);
    return view;
  } catch (error) {
    if (gl?.isContextLost()) return null; // try again on the next frame
    console.error("city-night cannot start", error);
    views.set(target, "unsupported");
    return null;
  }
}

/** Draws the rainy window into a 2D canvas, so previews and wallpapers share one path. */
export function renderCityNight(
  ctx: CanvasRenderingContext2D,
  options: CityNightRenderOptions,
): void {
  const { width, height } = ctx.canvas;
  if (width === 0 || height === 0) return;
  const view = viewFor(ctx.canvas, options.timeSec);
  if (!view) {
    ctx.fillStyle = "#0b1022";
    ctx.fillRect(0, 0, width, height);
    return;
  }
  const p = resolveCityParams(options.params, options.frozen);
  const elapsed = options.timeSec - view.lastTime;
  view.lastTime = options.timeSec;
  view.scene.render({
    dt: options.frozen ? 0 : Math.max(0, Math.min(0.1, elapsed)),
    lights: p.lights,
    traffic: p.traffic,
    warmth: p.skyGlow,
    rain: rainAmount(p),
    fireworks: options.frozen ? 0 : clamp01(options.fireworksPulse ?? 0),
  });
  ctx.drawImage(view.canvas, 0, 0);
}
