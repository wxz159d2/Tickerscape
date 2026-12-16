import { describe, expect, it } from "vitest";
import type { Layer } from "@tickerscape/contracts";
import { computeMoodWeights, DEFAULT_SCENE_PARAMS, evaluateLayerTransform } from "./motion.ts";
import { computeCoverRect } from "./renderer.ts";

describe("computeMoodWeights", () => {
  it("crossfades between down, base, and up variants and locks to base when frozen", () => {
    expect(computeMoodWeights(0.5, false)).toEqual({ base: 1, up: 0, down: 0 });
    expect(computeMoodWeights(1, false)).toEqual({ base: 0, up: 1, down: 0 });
    expect(computeMoodWeights(0, false)).toEqual({ base: 0, up: 0, down: 1 });
    expect(computeMoodWeights(0.75, false)).toEqual({ base: 0.5, up: 0.5, down: 0 });
    expect(computeMoodWeights(0.95, true)).toEqual({ base: 1, up: 0, down: 0 });
  });
});

describe("evaluateLayerTransform", () => {
  const sampleLayer: Layer = {
    id: "30-subject",
    file: "30-subject.png",
    role: "subject",
    depth: 0.65,
    pivot: [0.5, 1],
    motions: [
      { type: "sway", amplitude: 0.3, period_s: 4, drive: "wind" },
      { type: "breathe", amplitude: 0.25, period_s: 4, drive: "energy" },
      { type: "float", amplitude: 0.2, period_s: 4, drive: "energy" },
      { type: "drift", amplitude: 0.3, period_s: 20, drive: "wind" },
      { type: "flicker", amplitude: 0.25, period_s: 2, drive: "light" },
      { type: "mesh-wave", amplitude: 0.3, period_s: 4, drive: "wind" },
    ],
  };

  it("applies parallax and all 6 motion types smoothly", () => {
    const tf = evaluateLayerTransform(
      sampleLayer,
      DEFAULT_SCENE_PARAMS,
      1.0,
      { x: 0.5, y: -0.5 },
      { width: 1920, height: 1080 },
      false,
    );
    expect(tf.translateX).toBeGreaterThan(0);
    expect(tf.driftOffsetX).toBeGreaterThan(0);
    expect(Math.abs(tf.rotationRad)).toBeGreaterThan(0);
    expect(tf.scale).not.toBe(1);
    expect(tf.meshWaveAmplitudePx).toBeGreaterThan(0);
  });

  it("resets motion and parallax to neutral when frozen (Boss Key)", () => {
    const tf = evaluateLayerTransform(
      sampleLayer,
      { ...DEFAULT_SCENE_PARAMS, energy: 1, wind: 1 },
      1.0,
      { x: 1, y: 1 },
      { width: 1920, height: 1080 },
      true,
    );
    expect(tf.translateX).toBe(0);
    expect(tf.translateY).toBe(0);
    expect(tf.rotationRad).toBe(0);
    expect(tf.scale).toBe(1);
    expect(tf.meshWaveAmplitudePx).toBe(0);
  });
});

describe("computeCoverRect", () => {
  it("preserves exact pack aspect ratio on portrait, ultrawide, and 16:9 screens without stretching", () => {
    const packCanvas = { width: 1920, height: 1080 };
    const packAspect = packCanvas.width / packCanvas.height;

    for (const vp of [
      { width: 1080, height: 1920 }, // 9:16 portrait
      { width: 3440, height: 1440 }, // 21:9 ultrawide
      { width: 1920, height: 1080 }, // 16:9 standard
    ]) {
      const rect = computeCoverRect(packCanvas, vp, 1.08);
      expect(rect.drawW / rect.drawH).toBeCloseTo(packAspect, 6);
      expect(rect.drawW).toBeGreaterThanOrEqual(vp.width * 1.08 - 0.01);
      expect(rect.drawH).toBeGreaterThanOrEqual(vp.height * 1.08 - 0.01);
      expect(rect.originX).toBeLessThan(0);
      expect(rect.originY).toBeLessThan(0);
    }
  });
});
