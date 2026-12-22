import type { SessionState } from "@tickerscape/contracts";
import { createSceneRenderer, surgeTime } from "@tickerscape/theme-sdk/webgl";
import { InkScene, type FlowFrame } from "./scene.ts";

export interface InkFlowParams {
  flow: number;
  warmth: number;
  streams: number;
  glow: number;
  drops: number;
}

export const DEFAULT_INK_PARAMS: InkFlowParams = {
  flow: 0.35,
  warmth: 0.5,
  streams: 0.5,
  glow: 0.5,
  drops: 0.5,
};

export interface InkFlowRenderOptions {
  params: InkFlowParams;
  timeSec: number;
  session: SessionState;
  frozen: boolean;
  /** 0..1 remaining intensity of the `bloom` event. */
  bloomPulse?: number;
  /** 0..1 remaining part of the `volume_surge` event. */
  surgePulse?: number;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0.5));
}

export function resolveInkParams(raw: InkFlowParams, frozen: boolean): InkFlowParams {
  if (frozen) return { flow: 0, warmth: 0.5, streams: 0.5, glow: 0.5, drops: 0.5 };
  return {
    flow: clamp01(raw.flow),
    warmth: clamp01(raw.warmth),
    streams: clamp01(raw.streams),
    glow: clamp01(raw.glow),
    drops: clamp01(raw.drops),
  };
}

const render = createSceneRenderer<FlowFrame>({
  name: "ink-flow",
  background: "#04060c",
  create: (gl) => new InkScene(gl, { ...DEFAULT_INK_PARAMS, bloom: 0, surge: -1, dt: 0 }),
});

/** Draws the glowing ink into a 2D canvas, so previews and wallpapers share one path. */
export function renderInkFlow(ctx: CanvasRenderingContext2D, options: InkFlowRenderOptions): void {
  const { frozen } = options;
  const params = resolveInkParams(options.params, frozen);
  render(ctx, options.timeSec, (dt) => ({
    ...params,
    dt: frozen ? 0 : dt,
    bloom: frozen ? 0 : clamp01(options.bloomPulse ?? 0),
    surge: frozen ? -1 : surgeTime(options.surgePulse ?? 0),
  }));
}
