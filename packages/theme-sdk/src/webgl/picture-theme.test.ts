import { describe, expect, it, vi } from "vitest";
import { createLivingTheme, EventClock } from "./picture-theme.ts";
import { frameAround } from "./plate.ts";
import { SURGE_SECONDS, surgeLevel, surgeTime } from "./surge.ts";
import { createSceneRenderer } from "./view.ts";

function fakeContext() {
  const fillRect = vi.fn();
  const ctx = { canvas: { width: 160, height: 90 }, fillRect, fillStyle: "" };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, fillRect };
}

describe("scene renderer", () => {
  it("loads the pictures itself, once, when nobody preloaded the theme", () => {
    const load = vi.fn(() => Promise.resolve());
    const draw = createSceneRenderer({
      name: "test",
      background: "#123456",
      ready: () => false,
      load,
      create: () => ({ render: () => undefined }),
    });
    const { ctx, fillRect } = fakeContext();
    for (let i = 0; i < 3; i += 1) draw(ctx, i / 30, () => ({}));
    expect(load).toHaveBeenCalledTimes(1);
    expect(fillRect).toHaveBeenCalledTimes(3);
  });
});

describe("volume surge", () => {
  it("turns the falling pulse into seconds and a smooth envelope", () => {
    expect(surgeTime(0)).toBe(-1);
    expect(surgeTime(1)).toBe(0);
    expect(surgeTime(0.5)).toBeCloseTo(SURGE_SECONDS / 2);
    expect(surgeLevel(-1)).toBe(0);
    expect(surgeLevel(0)).toBe(0);
    expect(surgeLevel(3)).toBe(1);
    expect(surgeLevel(SURGE_SECONDS)).toBe(0);
  });
});

describe("living picture theme", () => {
  const theme = createLivingTheme({
    name: "test",
    background: "#000",
    defaults: { mood: 0.5, motion: 0.3 },
    still: { mood: 0.5, motion: 0.2 },
    images: { load: () => Promise.resolve(), current: () => undefined },
    eventSeconds: 4,
    create: () => ({ render: () => undefined }),
  });

  it("clamps params, fills gaps and shows neutral values while frozen", () => {
    expect(theme.resolve({ mood: 7, motion: Number.NaN }, false)).toEqual({ mood: 1, motion: 0.3 });
    expect(theme.resolve({ mood: 0.01, motion: 1 }, true)).toEqual({ mood: 0.5, motion: 0.2 });
  });

  it("runs an event to its end even when the pulse fades early", () => {
    const clock = new EventClock(4);
    expect(clock.step(0.1, 0)).toBe(-1);
    expect(clock.step(0.1, 1)).toBe(0);
    for (let i = 0; i < 20; i += 1) clock.step(0.1, 0);
    expect(clock.step(0.1, 0)).toBeCloseTo(2.1);
    for (let i = 0; i < 20; i += 1) clock.step(0.1, 0);
    expect(clock.step(0.1, 0)).toBe(-1);
  });

  it("keeps the subject inside the picture on every screen shape", () => {
    for (const aspect of [16 / 9, 16 / 10, 21 / 9, 32 / 9, 9 / 16]) {
      const { scale, offset } = frameAround(16 / 9, aspect, [0.7, 0.4]);
      for (let k = 0; k < 2; k += 1) {
        expect(offset[k]! - scale[k]! / 2).toBeGreaterThanOrEqual(-1e-9);
        expect(offset[k]! + scale[k]! / 2).toBeLessThanOrEqual(1 + 1e-9);
      }
    }
  });
});
