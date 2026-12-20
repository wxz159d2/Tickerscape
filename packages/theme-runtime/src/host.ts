import {
  isThemeMessage,
  type HostMessage,
  type Locale,
  type QualityLevel,
  type SessionState,
  type ThemeManifest,
  type ThemeMessage,
} from "@tickerscape/contracts";
import { clampUnit, defaultParams, filterParams, isAllowedEvent } from "./filter.ts";
import { PerfBudget, type PerfBudgetConfig, type PerfSample } from "./perf-budget.ts";

/**
 * Minimal postMessage transport abstraction so ThemeChannel is testable in Node
 * and reusable with real sandboxed iframes in the browser/WebView.
 */
export interface MessageTransport {
  post(message: HostMessage): void;
  onMessage(handler: (data: unknown) => void): () => void;
}

export interface ThemeHostOptions {
  manifest: ThemeManifest;
  locale: Locale;
  initialParams?: Record<string, number>;
  perfBudget?: Partial<PerfBudgetConfig>;
  onReady?: () => void;
  onPerf?: (sample: PerfSample, effectiveFps: number) => void;
}

/**
 * Manages the host side of the theme-protocol v0 channel:
 * - Handshakes on `ready` and sends `init` with manifest-filtered defaults
 * - Enforces manifest allowlists on `params` and `event`
 * - Enforces the performance budget and sends `fps` updates
 * - Supports immediate boss-key `freeze`
 */
export class ThemeChannel {
  private readonly manifest: ThemeManifest;
  private readonly transport: MessageTransport;
  private readonly budget: PerfBudget;
  private readonly unsubscribe: () => void;
  private readonly onReady?: () => void;
  private readonly onPerf?: (sample: PerfSample, effectiveFps: number) => void;

  private locale: Locale;
  private ready = false;
  private frozen = false;
  private session: SessionState = "open";
  private quality: QualityLevel = "auto";
  private latestParams: Record<string, number>;

  constructor(transport: MessageTransport, options: ThemeHostOptions) {
    this.manifest = options.manifest;
    this.transport = transport;
    this.locale = options.locale;
    this.onReady = options.onReady;
    this.onPerf = options.onPerf;
    this.budget = new PerfBudget({
      baseFps: options.manifest.defaultFps ?? 30,
      ...options.perfBudget,
    });
    this.latestParams = {
      ...defaultParams(options.manifest),
      ...(options.initialParams ? filterParams(options.manifest, options.initialParams) : {}),
    };

    this.unsubscribe = this.transport.onMessage((data) => {
      if (!isThemeMessage(data)) return;
      this.handleThemeMessage(data);
    });
  }

  get isReady(): boolean {
    return this.ready;
  }

  get isFrozen(): boolean {
    return this.frozen;
  }

  get targetFps(): number {
    return this.budget.currentTargetFps;
  }

  sendParams(rawParams: Record<string, number>, t = Date.now()): void {
    const filtered = filterParams(this.manifest, rawParams);
    if (Object.keys(filtered).length === 0) return;
    this.latestParams = { ...this.latestParams, ...filtered };
    if (!this.ready) return;
    this.transport.post({ type: "params", t, params: filtered });
  }

  sendEvent(name: string, intensity = 1, t = Date.now()): void {
    if (!isAllowedEvent(this.manifest, name)) return;
    if (!this.ready) return;
    this.transport.post({ type: "event", t, name, intensity: clampUnit(intensity, 1) });
  }

  setFreeze(on: boolean): void {
    this.frozen = on;
    if (!this.ready) return;
    this.transport.post({ type: "freeze", on });
  }

  setSession(state: SessionState): void {
    this.session = state;
    if (!this.ready) return;
    this.transport.post({ type: "session", state });
  }

  setQuality(level: QualityLevel): void {
    this.quality = level;
    if (!this.ready) return;
    this.transport.post({ type: "quality", level });
  }

  setExternalFpsCap(cap: number | null): void {
    const changed = this.budget.setExternalCap(cap);
    if (changed !== null && this.ready) {
      this.transport.post({ type: "fps", target: changed });
    }
  }

  dispose(): void {
    this.unsubscribe();
  }

  private handleThemeMessage(message: ThemeMessage): void {
    if (message.type === "ready") {
      this.ready = true;
      this.transport.post({
        type: "init",
        protocol: 0,
        locale: this.locale,
        params: { ...this.latestParams },
        fps: this.budget.currentTargetFps,
      });
      this.transport.post({ type: "session", state: this.session });
      if (this.quality !== "auto") {
        this.transport.post({ type: "quality", level: this.quality });
      }
      if (this.frozen) {
        this.transport.post({ type: "freeze", on: true });
      }
      this.onReady?.();
      return;
    }

    if (message.type === "perf") {
      const sample: PerfSample = { fps: message.fps, frameMs: message.frameMs };
      const adjusted = this.budget.record(sample);
      if (adjusted !== null && this.ready) {
        this.transport.post({ type: "fps", target: adjusted });
      }
      this.onPerf?.(sample, this.budget.currentTargetFps);
    }
  }
}

export const SANDBOX_ATTRIBUTES = "allow-scripts";

/**
 * Creates a strictly sandboxed iframe element for hosting a theme.
 * Omits `allow-same-origin`, `allow-forms`, `allow-popups`, and `allow-top-navigation`.
 */
export function createSandboxedIframe(
  doc: Document,
  source: { src?: string; srcdoc?: string },
): HTMLIFrameElement {
  const iframe = doc.createElement("iframe");
  iframe.setAttribute("sandbox", SANDBOX_ATTRIBUTES);
  iframe.setAttribute("referrerpolicy", "no-referrer");
  iframe.style.border = "0";
  iframe.style.width = "100%";
  iframe.style.height = "100%";
  iframe.style.display = "block";
  if (source.srcdoc !== undefined) {
    iframe.srcdoc = source.srcdoc;
  } else if (source.src !== undefined) {
    iframe.src = source.src;
  }
  return iframe;
}

/**
 * Wraps a browser HTMLIFrameElement as a MessageTransport.
 * Validates `event.source === iframe.contentWindow` before delivering messages.
 */
export function createIframeTransport(iframe: HTMLIFrameElement): MessageTransport {
  return {
    post(message: HostMessage): void {
      // Sandboxed iframes without allow-same-origin have an opaque "null" origin,
      // so postMessage uses "*" while the iframe itself cannot access parent/network.
      iframe.contentWindow?.postMessage(message, "*");
    },
    onMessage(handler: (data: unknown) => void): () => void {
      const listener = (event: MessageEvent<unknown>) => {
        if (event.source !== iframe.contentWindow) return;
        handler(event.data);
      };
      window.addEventListener("message", listener);
      return () => window.removeEventListener("message", listener);
    },
  };
}
