// Shared runner for one built-in theme inside the sandboxed iframe.
// Each theme entry imports only this runner and its own theme package so
// startup never loads unused theme scripts or image assets.
import type { SessionState } from "@tickerscape/contracts";
import { connectTheme } from "@tickerscape/theme-sdk";
import {
  releaseView,
  SURGE_EVENT,
  SURGE_SECONDS,
  takeGpuFrameMs,
} from "@tickerscape/theme-sdk/webgl";
import { canvasSize, QualityGovernor } from "./quality.ts";

export interface Picture {
  params: Record<string, number>;
  timeSec: number;
  session: SessionState;
  frozen: boolean;
  /** 1 when the event starts, 0 when it is over. */
  pulse: number;
  /** The same for the volume surge. */
  surge: number;
}

export interface BuiltinTheme {
  eventSeconds: number;
  /** Runs before the theme reports ready. */
  preload?(): Promise<void>;
  draw(ctx: CanvasRenderingContext2D, picture: Picture): void;
}

export async function startThemeFrame(theme: BuiltinTheme): Promise<void> {
  const canvas = document.querySelector("canvas");
  if (!canvas) {
    console.error("theme-frame: canvas element not found");
    return;
  }
  await theme.preload?.();
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw new Error("canvas is not available");
  const quality = new QualityGovernor();
  let timeSec = 0;
  let pulse = 0;
  let surge = 0;

  const resize = () => {
    const [w, h] = canvasSize(innerWidth, innerHeight, devicePixelRatio, quality.scale);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
  };

  const disconnect = connectTheme({
    // Frames arrive once a second; glide over a little longer than that.
    tauSeconds: 1.5,
    onEvent: (name) => {
      if (name === SURGE_EVENT) surge = 1;
      else pulse = 1;
    },
    onFreeze: () => {
      pulse = 0;
      surge = 0;
    },
    onQuality: (level) => quality.setChoice(level),
    onFrame: ({ dtSeconds, targetFps, params, session, frozen }) => {
      quality.record(dtSeconds, targetFps, takeGpuFrameMs(canvas));
      resize();
      const dt = Math.min(0.1, dtSeconds); // no jump after a pause
      if (!frozen) {
        timeSec += dt;
      }
      theme.draw(ctx, { params, timeSec, session, frozen, pulse, surge });
      if (!frozen) {
        pulse = Math.max(0, pulse - dt / theme.eventSeconds);
        surge = Math.max(0, surge - dt / SURGE_SECONDS);
      }
    },
  });

  // The host removes this frame when the theme changes. The browser may keep a removed page for
  // minutes, so give the large things back at once.
  addEventListener(
    "pagehide",
    () => {
      disconnect();
      releaseView(canvas);
      canvas.width = 0;
      canvas.height = 0;
      document.body.replaceChildren();
    },
    { once: true },
  );
}
