import type { HostMessage, ThemeManifest } from "@tickerscape/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fpsCapFor, WallpaperStage, type Layer } from "./stage.ts";

const manifest = (id: string, param: string): ThemeManifest => ({
  id,
  version: "0.1.0",
  protocol: 0,
  entry: "index.html",
  params: [{ name: param, description: "", default: 0.5 }],
  events: [{ name: "fireworks", description: "" }],
});

function setup() {
  const layers: {
    themeId: string;
    sent: HostMessage[];
    ready: () => void;
    revealed: boolean;
    removed: boolean;
  }[] = [];
  const stage = new WallpaperStage(
    [manifest("a", "mood"), manifest("b", "wind")],
    "en",
    (themeId): Layer => {
      let handler: (data: unknown) => void = () => {};
      const layer = {
        themeId,
        sent: [] as HostMessage[],
        ready: () => handler({ type: "ready", protocol: 0 }),
        revealed: false,
        removed: false,
      };
      layers.push(layer);
      return {
        transport: {
          post: (m) => layer.sent.push(m),
          onMessage: (h) => {
            handler = h;
            return () => {};
          },
        },
        reveal: () => (layer.revealed = true),
        remove: () => (layer.removed = true),
      };
    },
  );
  return { stage, layers };
}

describe("WallpaperStage", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("passes only declared params and events to the theme", () => {
    const { stage, layers } = setup();
    stage.show("a", { mood: 0.9, price: 1 });
    layers[0]!.ready();
    expect(layers[0]!.sent[0]).toMatchObject({ type: "init", params: { mood: 0.9 }, fps: 30 });

    stage.applyFrame({ t: 5, params: { mood: 0.2, price: 0.7 }, events: ["fireworks", "nope"] });
    expect(layers[0]!.sent.slice(2)).toEqual([
      { type: "params", t: 5, params: { mood: 0.2 } },
      { type: "event", t: 5, name: "fireworks", intensity: 1 },
    ]);
  });

  it("keeps the old theme until the new one is ready and faded in", () => {
    const { stage, layers } = setup();
    stage.show("a");
    layers[0]!.ready();
    stage.show("b");
    vi.runAllTimers();
    expect(layers[0]!.removed).toBe(false);
    layers[1]!.ready();
    expect(layers[1]!.revealed).toBe(true);
    expect(layers[0]!.removed).toBe(false);
    vi.runAllTimers();
    expect(layers.map((l) => l.removed)).toEqual([true, false]);
  });

  it("ignores unknown themes", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { stage, layers } = setup();
    stage.show("nope");
    expect(layers).toHaveLength(0);
    expect(error).toHaveBeenCalledOnce();
    error.mockRestore();
  });

  it("stops for full-screen apps, slows on battery saver and then recovers", () => {
    expect(fpsCapFor(null)).toBeNull();
    const { stage, layers } = setup();
    stage.setPause("fullscreen_app");
    stage.show("a");
    layers[0]!.ready();
    expect(layers[0]!.sent[0]).toMatchObject({ type: "init", fps: 0 });
    stage.setPause("battery_saver");
    stage.setPause(null);
    const fps = layers[0]!.sent.filter((m) => m.type === "fps");
    expect(fps.map((m) => m.target)).toEqual([10, 30]);
  });

  it("slows down on battery and passes on the chosen quality", () => {
    expect(fpsCapFor("on_battery")).toBe(15);
    const { stage, layers } = setup();
    stage.setQuality("low");
    stage.show("a");
    layers[0]!.ready();
    stage.setQuality("high");
    const levels = layers[0]!.sent.filter((m) => m.type === "quality");
    expect(levels.map((m) => m.level)).toEqual(["low", "high"]);
  });

  it("discards stale async loads and preserves params arriving during load", async () => {
    const { stage, layers } = setup();
    let resolveSlow!: (v: unknown) => void;
    const slow = stage.showAsync("a", () => new Promise((resolve) => (resolveSlow = resolve)), {
      mood: 0.2,
    });

    // User switches to theme "b" before "a" finishes loading -> "a" must be discarded.
    stage.show("b", { wind: 0.8 });
    layers[0]!.ready();
    resolveSlow({ type: "tickerscape:layer-pack", payload: {} });
    await slow;
    expect(layers.map((l) => l.themeId)).toEqual(["b"]);

    // Params arriving while an async load is in flight are preserved for the new theme.
    let resolveSecond!: (v: unknown) => void;
    const second = stage.showAsync("a", () => new Promise((resolve) => (resolveSecond = resolve)), {
      mood: 0.1,
    });
    stage.applyFrame({ t: 10, params: { mood: 0.95 }, events: [] });
    resolveSecond({ type: "tickerscape:layer-pack", payload: {} });
    await second;
    expect(layers).toHaveLength(2);
    layers[1]!.ready();
    expect(layers[1]!.sent[0]).toMatchObject({ type: "init", params: { mood: 0.95 } });
  });

  it("keeps previous theme when async payload is null", async () => {
    const { stage, layers } = setup();
    stage.show("a");
    layers[0]!.ready();
    await stage.showAsync("b", async () => null);
    expect(layers.map((l) => l.themeId)).toEqual(["a"]);
    expect(layers[0]!.removed).toBe(false);
  });

  it("forwards freeze immediately to active and newly mounted themes", () => {
    const { stage, layers } = setup();
    stage.show("a");
    layers[0]!.ready();
    stage.setFreeze(true);
    expect(layers[0]!.sent.at(-1)).toEqual({ type: "freeze", on: true });

    // A theme mounted while frozen receives freeze=true right after init/session.
    stage.show("b");
    layers[1]!.ready();
    expect(layers[1]!.sent.some((m) => m.type === "freeze" && m.on)).toBe(true);

    stage.setFreeze(false);
    expect(layers[1]!.sent.at(-1)).toEqual({ type: "freeze", on: false });
  });
});
