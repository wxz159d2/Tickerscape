import type { Locale, QualityLevel, ThemeManifest } from "@tickerscape/contracts";
import {
  createIframeTransport,
  createSandboxedIframe,
  ThemeChannel,
  type MessageTransport,
} from "@tickerscape/theme-runtime";

export type PauseReason = "fullscreen_app" | "battery_saver" | "on_battery" | "covered" | "locked";

/** `wallpaper://frame` payload (docs/contracts/ipc.md). */
export interface WallpaperFrame {
  t: number;
  params: Record<string, number>;
  events: string[];
}

/** One sandboxed theme on screen. */
export interface Layer {
  transport: MessageTransport;
  /** Optional channel for non-protocol host payloads (e.g. saved LayerPack PNGs). */
  postRaw?(message: unknown): void;
  /** Optional listener invoked if the iframe reports a layer-pack decode failure. */
  onError?(handler: () => void): () => void;
  reveal(): void;
  remove(): void;
}

const BATTERY_SAVER_FPS = 10;
const ON_BATTERY_FPS = 15;
const FADE_MS = 900;

/** Null means no cap; 0 stops drawing. */
export function fpsCapFor(pause: PauseReason | null): number | null {
  if (pause === null) return null;
  if (pause === "on_battery") return ON_BATTERY_FPS;
  return pause === "battery_saver" ? BATTERY_SAVER_FPS : 0;
}

/**
 * Shows one theme at a time. A new theme loads behind the scenes and fades in
 * over the old one when it is ready, so the desktop never flashes.
 */
export class WallpaperStage {
  private readonly manifests: ReadonlyMap<string, ThemeManifest>;
  private readonly locale: Locale;
  private readonly createLayer: (themeId: string) => Layer;
  private active: { channel: ThemeChannel; layer: Layer; offError?: () => void }[] = [];
  private pause: PauseReason | null = null;
  private frozen = false;
  private quality: QualityLevel = "auto";
  private requestSeq = 0;
  private pendingParams: Record<string, number> = {};

  constructor(
    manifests: readonly ThemeManifest[],
    locale: Locale,
    createLayer: (themeId: string) => Layer,
  ) {
    this.manifests = new Map(manifests.map((m) => [m.id, m]));
    this.locale = locale;
    this.createLayer = createLayer;
  }

  show(themeId: string, params: Record<string, number> = {}, extraMessage?: unknown): void {
    this.requestSeq += 1;
    this.showResolved(themeId, params, extraMessage);
  }

  /**
   * Loads an async host payload (such as a saved LayerPack) before mounting the
   * theme. Uses a monotonically increasing sequence number so slower loads never
   * overwrite a newer theme selection, and merges any params arriving in flight.
   */
  async showAsync(
    themeId: string,
    loadExtra: () => Promise<unknown | null>,
    params: Record<string, number> = {},
  ): Promise<void> {
    const seq = ++this.requestSeq;
    this.pendingParams = { ...params };
    let extra: unknown | null = null;
    try {
      extra = await loadExtra();
    } catch (err) {
      console.error(`failed to load payload for ${themeId}:`, err);
      return;
    }
    if (seq !== this.requestSeq) return;
    if (extra === null || extra === undefined) return;
    const merged = { ...params, ...this.pendingParams };
    this.showResolved(themeId, merged, extra);
  }

  private showResolved(
    themeId: string,
    params: Record<string, number>,
    extraMessage?: unknown,
  ): void {
    const manifest = this.manifests.get(themeId);
    if (!manifest) {
      console.error(`unknown theme ${themeId}`);
      return;
    }
    const layer = this.createLayer(themeId);
    const channel = new ThemeChannel(layer.transport, {
      manifest,
      locale: this.locale,
      initialParams: params,
      onReady: () => {
        layer.reveal();
        setTimeout(() => this.removeBefore(channel), FADE_MS);
      },
    });
    const entry: { channel: ThemeChannel; layer: Layer; offError?: () => void } = {
      channel,
      layer,
    };
    entry.offError = layer.onError?.(() => {
      this.removeEntry(entry);
    });
    if (extraMessage !== undefined) {
      layer.postRaw?.(extraMessage);
    }
    channel.setExternalFpsCap(fpsCapFor(this.pause));
    channel.setQuality(this.quality);
    if (this.frozen) {
      channel.setFreeze(true);
    }
    this.active.push(entry);
  }

  private removeEntry(target: {
    channel: ThemeChannel;
    layer: Layer;
    offError?: () => void;
  }): void {
    const idx = this.active.indexOf(target);
    if (idx === -1) return;
    this.active.splice(idx, 1);
    target.offError?.();
    target.channel.dispose();
    target.layer.remove();
  }

  applyFrame(frame: WallpaperFrame): void {
    this.pendingParams = { ...this.pendingParams, ...frame.params };
    const channel = this.active.at(-1)?.channel;
    if (!channel) return;
    channel.sendParams(frame.params, frame.t);
    for (const name of frame.events) channel.sendEvent(name, 1, frame.t);
  }

  setPause(pause: PauseReason | null): void {
    this.pause = pause;
    for (const { channel } of this.active) channel.setExternalFpsCap(fpsCapFor(pause));
  }

  setQuality(level: QualityLevel): void {
    this.quality = level;
    for (const { channel } of this.active) channel.setQuality(level);
  }

  setFreeze(on: boolean): void {
    this.frozen = on;
    for (const { channel } of this.active) channel.setFreeze(on);
  }

  private removeBefore(channel: ThemeChannel): void {
    const index = this.active.findIndex((a) => a.channel === channel);
    for (const old of this.active.splice(0, Math.max(0, index))) {
      old.offError?.();
      old.channel.dispose();
      old.layer.remove();
    }
  }
}

/** Real layers: a sandboxed iframe that runs public/theme-frame.html. */
export function createIframeLayer(doc: Document, themeId: string): Layer {
  const iframe = createSandboxedIframe(doc, {
    src: `theme-frame.html?theme=${encodeURIComponent(themeId)}`,
  });
  iframe.style.position = "fixed";
  iframe.style.inset = "0";
  iframe.style.opacity = "0";
  iframe.style.transition = `opacity ${FADE_MS}ms ease`;
  let loaded = false;
  const queuedRaw: unknown[] = [];
  iframe.addEventListener("load", () => {
    loaded = true;
    for (const msg of queuedRaw.splice(0)) {
      iframe.contentWindow?.postMessage(msg, "*");
    }
  });
  doc.body.append(iframe);
  return {
    transport: createIframeTransport(iframe),
    postRaw: (message: unknown) => {
      if (loaded) {
        iframe.contentWindow?.postMessage(message, "*");
      } else {
        queuedRaw.push(message);
      }
    },
    onError: (handler: () => void) => {
      const win = doc.defaultView;
      if (!win) return () => {};
      const listener = (event: MessageEvent<unknown>) => {
        if (event.source !== iframe.contentWindow) return;
        if ((event.data as { type?: string } | null)?.type === "tickerscape:layer-pack-error") {
          handler();
        }
      };
      win.addEventListener("message", listener);
      return () => win.removeEventListener("message", listener);
    },
    reveal: () => {
      iframe.style.opacity = "1";
    },
    remove: () => iframe.remove(),
  };
}
