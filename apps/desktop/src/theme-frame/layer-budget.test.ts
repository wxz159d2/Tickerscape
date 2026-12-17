import { describe, expect, it } from "vitest";
import {
  computeLayerDecodeSize,
  DEFAULT_DECODE_BUDGET_BYTES,
  MAX_DRAW_DIMENSION,
} from "./layer-budget.ts";

describe("computeLayerDecodeSize", () => {
  it("scales 8-layer 4K packs to <= 2560px wide within memory budget", () => {
    const [w, h] = computeLayerDecodeSize(3840, 2160, 8, 3840, 2160, 1);
    expect(w).toBeLessThanOrEqual(MAX_DRAW_DIMENSION);
    expect(w).toBe(2560);
    expect(h).toBe(1440);
    expect(w * h * 4 * 8).toBeLessThanOrEqual(DEFAULT_DECODE_BUDGET_BYTES);
  });

  it("scales 8-layer 4K packs with 3 attachments each (32 files) down to fit within 256 MB", () => {
    const [w, h] = computeLayerDecodeSize(3840, 2160, 32, 3840, 2160, 1);
    expect(w).toBeGreaterThan(0);
    expect(h).toBeGreaterThan(0);
    expect(w * h * 4 * 32).toBeLessThanOrEqual(DEFAULT_DECODE_BUDGET_BYTES);
    // Preserves 16:9 aspect ratio within rounding
    expect(Math.abs(w / h - 16 / 9)).toBeLessThan(0.01);
  });

  it("scales 5120x1440 ultrawide packs to <= 2560px wide while keeping 32:9 aspect", () => {
    const [w, h] = computeLayerDecodeSize(5120, 1440, 8, 5120, 1440, 1);
    expect(w).toBe(2560);
    expect(h).toBe(720);
    expect(w * h * 4 * 8).toBeLessThanOrEqual(DEFAULT_DECODE_BUDGET_BYTES);
  });

  it("never upscales 1920x1080 packs on 4K displays", () => {
    const [w, h] = computeLayerDecodeSize(1920, 1080, 4, 3840, 2160, 2);
    expect(w).toBe(1920);
    expect(h).toBe(1080);
  });
});
