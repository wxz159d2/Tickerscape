import { describe, expect, it } from "vitest";
import starterManifest from "../templates/starter/manifest.json";
import { resolveStarterParams } from "../templates/starter/src/index.ts";
import { ParamSmoother } from "./client.ts";
import {
  buildLayerFileNames,
  generateLayerSplitPrompt,
  generateVariantPrompt,
} from "./layer-prompts.ts";
import { computeGridMotionDiff } from "./motion-metrics.ts";
import { REPLAY_SCENARIOS, replayEventsBetween, sampleReplay } from "./replay.ts";
import {
  CAMERA_GLSL,
  FOG_GLSL,
  QualityTierSelector,
  TONEMAP_GLSL,
  WATER_REFLECTION_GLSL,
  WindField,
} from "./webgl/index.ts";

describe("ParamSmoother", () => {
  it("smoothly approaches target values and clamps to 0..1", () => {
    const smoother = new ParamSmoother({ mood: 0.5 }, 0.5);
    smoother.setTargets({ mood: 1.4 });
    const mid = smoother.step(0.5);
    expect(mid.mood).toBeGreaterThan(0.75);
    expect(mid.mood).toBeLessThan(1.0);
    for (let i = 0; i < 20; i += 1) {
      smoother.step(0.5);
    }
    expect(smoother.get("mood")).toBeCloseTo(1.0, 4);
  });
});

describe("historical replay scenarios", () => {
  it("reports each keyframe event once per pass", () => {
    const rally = REPLAY_SCENARIOS["rally-day"];
    const names = (from: number, to: number) =>
      replayEventsBetween(rally, from, to).map((e) => e.name);
    expect(names(0.6, 0.64)).toEqual([]);
    expect(names(0.64, 0.65)).toEqual(["fireworks"]);
    expect(names(0.65, 0.7)).toEqual([]);
    expect(names(0.98, 0.01)).toEqual([]); // Started over.
    expect(names(0.5, 0.1)).toEqual(["fireworks"]);
  });

  it("provides rally, crash, and sideways scenarios with smooth interpolation", () => {
    const rallyMid = sampleReplay(REPLAY_SCENARIOS["rally-day"], 0.65);
    expect(rallyMid.params.mood).toBeGreaterThan(0.9);
    expect(rallyMid.session).toBe("open");

    const crashMid = sampleReplay(REPLAY_SCENARIOS["crash-day"], 0.7);
    expect(crashMid.params.mood).toBeLessThan(0.1);
    expect(crashMid.params.weather).toBeGreaterThan(0.9);

    const sidewaysStart = sampleReplay(REPLAY_SCENARIOS["sideways-day"], 0);
    expect(sidewaysStart.params.mood).toBeCloseTo(0.5, 4);
  });
});

describe("layer prompt generator", () => {
  it("builds contract-compliant filenames including -a/-b suffixes for duplicate roles", () => {
    const names = buildLayerFileNames([
      { role: "background" },
      { role: "mid" },
      { role: "mid" },
      { role: "subject" },
    ]);
    expect(names).toEqual(["00-background.png", "20-mid-a.png", "20-mid-b.png", "30-subject.png"]);
  });

  it("generates English split and variant prompts matching layer-pack §5", () => {
    const prompt = generateLayerSplitPrompt({
      width: 3840,
      height: 2160,
      slots: [{ role: "background" }, { role: "subject" }, { role: "near" }],
    });
    expect(prompt).toContain("Split the attached image into 3 separate layers");
    expect(prompt).toContain("3840x2160 pixels");
    expect(prompt).toContain("00-background.png, 30-subject.png, 40-near.png");

    const variant = generateVariantPrompt("00-background.png");
    expect(variant).toContain('"00-background.up.png"');
    expect(variant).toContain('"00-background.down.png"');
  });
});

describe("starter template", () => {
  it("declares 4 params and 1 event and freezes neutrally", () => {
    expect(starterManifest.protocol).toBe(0);
    expect(starterManifest.params).toHaveLength(4);
    expect(starterManifest.events).toHaveLength(1);
    expect(
      resolveStarterParams({ warmth: 0.98, activity: 0.95, brightness: 0.9, mist: 0.8 }, true),
    ).toEqual({ warmth: 0.5, activity: 0.05, brightness: 0.45, mist: 0.12 });
  });
});

describe("WindField and shared shader snippets", () => {
  it("stays alive even when calm=1 and volatility=0, and freezes cleanly", () => {
    const wind = new WindField();
    const calm1 = wind.step(1.0, { volatility: 0, calm: 1 }, false);
    const calm2 = wind.step(1.0, { volatility: 0, calm: 1 }, false);
    expect(calm1.strength).toBeGreaterThanOrEqual(0.2);
    expect(calm2.phase).toBeGreaterThan(calm1.phase);

    const frozen = wind.step(1.0, { volatility: 1, calm: 0 }, true);
    expect(frozen).toEqual(calm2);

    const volatile = wind.step(2.0, { volatility: 1, calm: 0 }, false);
    expect(volatile.strength).toBeGreaterThan(calm2.strength);
    expect(wind.sampleSpatial(0.2, 0.5)).not.toBe(wind.sampleSpatial(0.7, 0.5));
  });

  it("exports non-empty GLSL water reflection and fog helpers", () => {
    expect(WATER_REFLECTION_GLSL).toContain("tsWaterNormal");
    expect(WATER_REFLECTION_GLSL).toContain("tsWaterReflect");
    expect(WATER_REFLECTION_GLSL).toContain("tsWaterGlint");
    expect(FOG_GLSL).toContain("tsAdvectedFog");
    expect(CAMERA_GLSL).toContain("tsProject");
    expect(TONEMAP_GLSL).toContain("tsSoftShoulder");
  });

  it("QualityTierSelector steps down under sustained pressure and recovers cleanly", () => {
    const sel = new QualityTierSelector("high");
    expect(sel.current).toBe("high");
    for (let i = 0; i < 60; i += 1) sel.record(24, 1);
    expect(sel.current).toBe("medium");
    for (let i = 0; i < 60; i += 1) sel.record(26, 1);
    expect(sel.current).toBe("low");
    for (let i = 0; i < 200; i += 1) sel.record(4, 1);
    expect(sel.current).not.toBe("low");
  });
});

describe("computeGridMotionDiff", () => {
  it("reports exact zero for identical frames and accurate cell ratio for partial motion", () => {
    const w = 32;
    const h = 18;
    const a = new Uint8ClampedArray(w * h * 4).fill(100);
    const b = new Uint8ClampedArray(a);

    const identical = computeGridMotionDiff(a, b, w, h);
    expect(identical.changedCellRatio).toBe(0);
    expect(identical.meanDelta).toBe(0);

    // Mutate top-left 2x2 cell (1 out of 16*9 = 144 cells)
    for (let y = 0; y < 2; y += 1) {
      for (let x = 0; x < 2; x += 1) {
        const idx = (y * w + x) * 4;
        b[idx] = 160;
        b[idx + 1] = 160;
        b[idx + 2] = 160;
      }
    }
    const diff = computeGridMotionDiff(a, b, w, h);
    expect(diff.changedCells).toBe(1);
    expect(diff.changedCellRatio).toBeCloseTo(1 / 144, 5);
    expect(diff.maxCellDelta).toBeCloseTo(60, 4);
  });
});
