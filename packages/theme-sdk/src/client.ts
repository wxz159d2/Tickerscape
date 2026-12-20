import type {
  HostMessage,
  Locale,
  QualityLevel,
  SessionState,
  ThemeMessage,
} from "@tickerscape/contracts";

/**
 * Exponential parameter smoother so visual changes glide smoothly instead of jumping.
 */
export class ParamSmoother {
  private readonly current = new Map<string, number>();
  private readonly target = new Map<string, number>();
  private readonly tauSeconds: number;

  constructor(initial: Record<string, number> = {}, tauSeconds = 0.45) {
    this.tauSeconds = Math.max(0.01, tauSeconds);
    for (const [k, v] of Object.entries(initial)) {
      this.current.set(k, v);
      this.target.set(k, v);
    }
  }

  setImmediate(params: Record<string, number>): void {
    for (const [k, v] of Object.entries(params)) {
      if (!Number.isFinite(v)) continue;
      const clamped = Math.max(0, Math.min(1, v));
      this.current.set(k, clamped);
      this.target.set(k, clamped);
    }
  }

  setTargets(params: Record<string, number>): void {
    for (const [k, v] of Object.entries(params)) {
      if (!Number.isFinite(v)) continue;
      const clamped = Math.max(0, Math.min(1, v));
      if (!this.current.has(k)) {
        this.current.set(k, clamped);
      }
      this.target.set(k, clamped);
    }
  }

  step(dtSeconds: number): Record<string, number> {
    const dt = Math.max(0, Math.min(1, dtSeconds));
    const alpha = 1 - Math.exp(-dt / this.tauSeconds);
    const snapshot: Record<string, number> = {};
    for (const [key, tgt] of this.target.entries()) {
      const cur = this.current.get(key) ?? tgt;
      const next = cur + (tgt - cur) * alpha;
      this.current.set(key, next);
      snapshot[key] = next;
    }
    return snapshot;
  }

  get(key: string, fallback = 0.5): number {
    return this.current.get(key) ?? fallback;
  }

  snapshot(): Record<string, number> {
    return Object.fromEntries(this.current.entries());
  }
}

export interface ThemeClientCallbacks {
  onInit?: (info: { locale: Locale; params: Record<string, number>; fps: number }) => void;
  onFrame: (ctx: {
    nowMs: number;
    dtSeconds: number;
    /** Frame rate the host currently allows. */
    targetFps: number;
    params: Record<string, number>;
    session: SessionState;
    frozen: boolean;
  }) => void;
  onEvent?: (name: string, intensity: number, t: number) => void;
  onFreeze?: (on: boolean) => void;
  /** The drawing effort the user chose changed. */
  onQuality?: (level: QualityLevel) => void;
  tauSeconds?: number;
}

/** Wakes this long before a frame is due, so it still catches the right screen refresh. */
const WAKE_EARLY_MS = 8;

/**
 * Connects a sandboxed theme to the host over `window.postMessage` (theme-protocol v0),
 * smoothing parameters, obeying FPS caps, handling boss-key freeze, and reporting perf.
 */
export function connectTheme(callbacks: ThemeClientCallbacks): () => void {
  const smoother = new ParamSmoother({}, callbacks.tauSeconds ?? 0.45);
  let targetFps = 30;
  let frozen = false;
  let session: SessionState = "open";
  let rafId = 0;
  let timerId: ReturnType<typeof setTimeout> | 0 = 0;
  let lastTickMs = 0;
  let lastRenderMs = 0;
  let perfWindowStart = 0;
  let perfFrames = 0;
  let perfFrameMsSum = 0;

  const postToHost = (msg: ThemeMessage) => {
    window.parent?.postMessage(msg, "*");
  };

  const renderOnce = (nowMs: number, dtSeconds: number) => {
    const t0 = performance.now();
    const params = frozen ? smoother.snapshot() : smoother.step(dtSeconds);
    callbacks.onFrame({ nowMs, dtSeconds, targetFps, params, session, frozen });
    const costMs = performance.now() - t0;

    perfFrames += 1;
    perfFrameMsSum += costMs;
    if (perfWindowStart === 0) perfWindowStart = nowMs;
    const elapsed = nowMs - perfWindowStart;
    if (elapsed >= 2000 && perfFrames > 0) {
      postToHost({
        type: "perf",
        fps: Math.round((perfFrames * 1000) / elapsed),
        frameMs: Number((perfFrameMsSum / perfFrames).toFixed(2)),
      });
      perfWindowStart = nowMs;
      perfFrames = 0;
      perfFrameMsSum = 0;
    }
  };

  const requestFrame = () => {
    timerId = 0;
    rafId = window.requestAnimationFrame(loop);
  };

  /**
   * Sleeps on a timer between frames. Asking for every screen refresh and skipping most of
   * them would keep the browser and the desktop compositor busy at 60 to 240 Hz.
   */
  const schedule = () => {
    if (rafId !== 0 || timerId !== 0 || frozen || targetFps <= 0) return;
    const sinceLast = lastRenderMs > 0 ? performance.now() - lastRenderMs : Infinity;
    const waitMs = 1000 / targetFps - sinceLast - WAKE_EARLY_MS;
    if (waitMs > 1) timerId = setTimeout(requestFrame, waitMs);
    else requestFrame();
  };

  const cancelPending = () => {
    window.cancelAnimationFrame(rafId);
    if (timerId !== 0) clearTimeout(timerId);
    rafId = 0;
    timerId = 0;
  };

  /** Applies a new rate or freeze state. A pause must not count as one long, slow frame. */
  const restart = () => {
    cancelPending();
    lastTickMs = 0;
    lastRenderMs = 0;
    perfWindowStart = 0;
    perfFrames = 0;
    perfFrameMsSum = 0;
    schedule();
  };

  const loop = (nowMs: number) => {
    rafId = 0;
    const minInterval = 1000 / targetFps;
    if (lastRenderMs > 0 && nowMs - lastRenderMs < minInterval * 0.92) {
      requestFrame();
      return;
    }
    const dtSeconds = lastTickMs > 0 ? (nowMs - lastTickMs) / 1000 : 1 / targetFps;
    lastTickMs = nowMs;
    lastRenderMs = nowMs;
    try {
      renderOnce(nowMs, dtSeconds);
    } finally {
      schedule(); // one failed frame must not stop the picture for good
    }
  };

  const onMessage = (event: MessageEvent<unknown>) => {
    const data = event.data as HostMessage | null;
    if (!data || typeof data !== "object" || !("type" in data)) return;

    switch (data.type) {
      case "init":
        targetFps = data.fps;
        smoother.setImmediate(data.params);
        callbacks.onInit?.({ locale: data.locale, params: data.params, fps: data.fps });
        renderOnce(performance.now(), 0);
        restart();
        break;
      case "params":
        smoother.setTargets(data.params);
        break;
      case "event":
        callbacks.onEvent?.(data.name, data.intensity, data.t);
        break;
      case "freeze":
        frozen = data.on;
        callbacks.onFreeze?.(data.on);
        renderOnce(performance.now(), 0);
        restart();
        break;
      case "fps":
        targetFps = Math.max(0, data.target);
        restart();
        break;
      case "quality":
        callbacks.onQuality?.(data.level);
        break;
      case "session":
        session = data.state;
        break;
    }
  };

  window.addEventListener("message", onMessage);
  schedule();
  postToHost({ type: "ready", protocol: 0 });

  return () => {
    window.removeEventListener("message", onMessage);
    cancelPending();
  };
}
