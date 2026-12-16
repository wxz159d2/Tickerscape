import { describe, expect, it } from "vitest";
import starterManifest from "../templates/starter/manifest.json";
import { resolveStarterParams } from "../templates/starter/src/index.ts";
import { ParamSmoother } from "./client.ts";
import {
  buildLayerFileNames,
  generateLayerSplitPrompt,
  generateVariantPrompt,
} from "./layer-prompts.ts";
import { REPLAY_SCENARIOS, replayEventsBetween, sampleReplay } from "./replay.ts";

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
