// Runs a WebGL2 scene behind a 2D canvas, so previews and wallpapers share one path.
import { GpuTimer } from "./gpu-timer.ts";

export interface Scene<Frame> {
  render(frame: Frame): void;
  /** Keeps the scene when the canvas changes size. Without it the scene is rebuilt. */
  resize?(width: number, height: number): void;
}

export interface SceneOptions<Frame> {
  /** Theme id, for error messages. */
  name: string;
  /** Shown while loading and where WebGL2 cannot run. */
  background: string;
  create(gl: WebGL2RenderingContext): Scene<Frame>;
}

/** A theme with pictures must say how to load them, or a preview would stay empty. */
export type Pictures =
  | { ready?: undefined; load?: undefined }
  | {
      ready(): boolean;
      /** Called once while `ready` is false, so nobody has to preload the theme. */
      load(): Promise<unknown>;
    };

interface View<Frame> {
  canvas: HTMLCanvasElement;
  gl: WebGL2RenderingContext;
  scene: Scene<Frame>;
  timer: GpuTimer;
  lastTime: number;
}

const timers = new WeakMap<HTMLCanvasElement, GpuTimer>();

/**
 * GPU time in milliseconds of a recent frame drawn to `target`. Each measurement is returned
 * once; null when there is no new one or the browser cannot measure.
 */
export function takeGpuFrameMs(target: HTMLCanvasElement): number | null {
  return timers.get(target)?.take() ?? null;
}

const releases = new WeakMap<HTMLCanvasElement, () => void>();

/**
 * Gives back the GPU memory and the canvas behind `target` now. Without it they stay until the
 * browser collects garbage, which can take minutes. Drawing to `target` again starts a new scene.
 */
export function releaseView(target: HTMLCanvasElement): void {
  releases.get(target)?.();
}

/** Longest step a scene has to handle, in seconds. */
const MAX_STEP = 0.1;

/**
 * Returns a function that draws one frame. It calls `frame` with the seconds
 * since the previous one, and keeps one scene per target canvas.
 */
export function createSceneRenderer<Frame>(options: SceneOptions<Frame> & Pictures) {
  let loading: Promise<unknown> | undefined;
  const views = new WeakMap<HTMLCanvasElement, View<Frame> | "unsupported">();

  function release(target: HTMLCanvasElement): void {
    const view = views.get(target);
    views.delete(target);
    timers.delete(target);
    releases.delete(target);
    if (!view || view === "unsupported") return;
    view.gl.getExtension("WEBGL_lose_context")?.loseContext();
    view.canvas.width = 0;
    view.canvas.height = 0;
  }

  function viewFor(target: HTMLCanvasElement, timeSec: number): View<Frame> | null {
    const { width, height } = target;
    const existing = views.get(target);
    if (existing === "unsupported") return null;
    if (existing) {
      const { canvas, gl, scene } = existing;
      if (!gl.isContextLost()) {
        if (canvas.width === width && canvas.height === height) return existing;
        if (scene.resize) {
          canvas.width = width;
          canvas.height = height;
          scene.resize(width, height);
          return existing;
        }
      }
      release(target);
    }

    if (options.ready && !options.ready()) {
      loading ??= options.load().catch((error: unknown) => {
        console.error(`${options.name} cannot load its pictures`, error);
      });
      return null;
    }
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false });
    try {
      if (!gl) throw new Error("WebGL2 is not available");
      const view = {
        canvas,
        gl,
        scene: options.create(gl),
        timer: new GpuTimer(gl),
        lastTime: timeSec,
      };
      views.set(target, view);
      timers.set(target, view.timer);
      releases.set(target, () => release(target));
      return view;
    } catch (error) {
      if (gl?.isContextLost()) return null; // try again on the next frame
      console.error(`${options.name} cannot start`, error);
      views.set(target, "unsupported");
      return null;
    }
  }

  return (ctx: CanvasRenderingContext2D, timeSec: number, frame: (dt: number) => Frame): void => {
    const { width, height } = ctx.canvas;
    if (width === 0 || height === 0) return;
    const view = viewFor(ctx.canvas, timeSec);
    if (!view) {
      ctx.fillStyle = options.background;
      ctx.fillRect(0, 0, width, height);
      return;
    }
    const dt = Math.max(0, Math.min(MAX_STEP, timeSec - view.lastTime));
    view.lastTime = timeSec;
    view.timer.begin();
    view.scene.render(frame(dt));
    view.timer.end();
    ctx.drawImage(view.canvas, 0, 0);
  };
}
