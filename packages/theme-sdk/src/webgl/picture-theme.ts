// The part every living picture theme shares: parameters, loading and freezing.
import type { SessionState } from "@tickerscape/contracts";
import type { ImageSet } from "./plate.ts";
import { surgeTime } from "./surge.ts";
import { createSceneRenderer, type Scene } from "./view.ts";

export interface LivingFrame<P> {
  params: P;
  /** Seconds since the last frame; 0 while frozen. */
  dt: number;
  frozen: boolean;
  /** 1 while the market is closed. Motion gets gentler, never still. */
  calm: number;
  /** Seconds since the theme event started, or -1. */
  event: number;
  /** Seconds since the volume surge started, or -1. */
  surge: number;
}

export interface LivingOptions {
  params: Record<string, number>;
  timeSec: number;
  session: SessionState;
  frozen: boolean;
  /** 1 when the event starts, falling to 0. */
  pulse?: number;
  /** The same for the volume surge. */
  surge?: number;
}

export interface LivingThemeSpec<P, K extends string> {
  name: string;
  background: string;
  defaults: P;
  /** What a frozen picture shows, whatever the market does. */
  still: P;
  images: ImageSet<K>;
  eventSeconds: number;
  create(gl: WebGL2RenderingContext, images: Record<K, HTMLImageElement>): Scene<LivingFrame<P>>;
}

/** Turns a falling 1..0 pulse into seconds since the event started. */
export class EventClock {
  private at = -1;
  private last = 0;
  private readonly seconds: number;

  constructor(seconds: number) {
    this.seconds = seconds;
  }

  step(dt: number, pulse: number): number {
    if (pulse > 0.7 && this.last <= 0.7) this.at = 0;
    else if (this.at >= 0) this.at += dt;
    if (this.at > this.seconds) this.at = -1;
    this.last = pulse;
    return this.at;
  }
}

export interface LivingTheme<P> {
  id: string;
  eventSeconds: number;
  defaults: P;
  preload(): Promise<void>;
  resolve(params: Record<string, number>, frozen: boolean): P;
  render(ctx: CanvasRenderingContext2D, options: LivingOptions): void;
}

export function createLivingTheme<P extends { [K in keyof P]: number }, K extends string>(
  spec: LivingThemeSpec<P, K>,
): LivingTheme<P> {
  const clocks = new WeakMap<HTMLCanvasElement, EventClock>();
  const draw = createSceneRenderer<LivingFrame<P>>({
    name: spec.name,
    background: spec.background,
    ready: () => spec.images.current() !== undefined,
    load: () => spec.images.load(),
    create(gl) {
      const images = spec.images.current();
      if (!images) throw new Error(`${spec.name} pictures are not loaded`);
      return spec.create(gl, images);
    },
  });

  const resolve = (params: Record<string, number>, frozen: boolean): P => {
    if (frozen) return { ...spec.still };
    const out: Record<string, number> = {};
    for (const [name, fallback] of Object.entries<number>(spec.defaults)) {
      const value = params[name];
      out[name] =
        value === undefined || !Number.isFinite(value) ? fallback : Math.max(0, Math.min(1, value));
    }
    return out as P;
  };

  return {
    id: spec.name,
    eventSeconds: spec.eventSeconds,
    defaults: spec.defaults,
    preload: () => spec.images.load(),
    resolve,
    render(ctx, { params, timeSec, session, frozen, pulse = 0, surge = 0 }) {
      let clock = clocks.get(ctx.canvas);
      if (!clock) clocks.set(ctx.canvas, (clock = new EventClock(spec.eventSeconds)));
      draw(ctx, timeSec, (elapsed) => {
        const dt = frozen ? 0 : elapsed;
        return {
          params: resolve(params, frozen),
          dt,
          frozen,
          calm: session === "closed" ? 1 : 0,
          event: frozen ? -1 : clock.step(dt, pulse),
          surge: frozen ? -1 : surgeTime(surge),
        };
      });
    },
  };
}
