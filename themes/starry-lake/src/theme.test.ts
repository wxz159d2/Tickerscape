import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import {
  coverFit,
  DEFAULT_STARRY_LAKE_PARAMS,
  resolveStarryLakeParams,
  SkySimulation,
} from "./index.ts";
import { meteorRate } from "./sky.ts";

describe("starry-lake theme", () => {
  it("clamps params to 0..1 and freezes to calm neutral values", () => {
    expect(manifest.id).toBe("starry-lake");
    expect(manifest.params.map((p) => p.name)).toEqual([
      "clarity",
      "waves",
      "starlight",
      "mist",
      "meteors",
    ]);
    expect(manifest.events.map((e) => e.name)).toEqual(["meteor_shower"]);

    expect(
      resolveStarryLakeParams(
        { clarity: 1.5, waves: -0.3, starlight: Number.NaN, mist: 0.4, meteors: 2 },
        false,
      ),
    ).toEqual({ clarity: 1, waves: 0, starlight: 0.5, mist: 0.4, meteors: 1 });

    const busy = { clarity: 0.99, waves: 0.95, starlight: 0.99, mist: 0.9, meteors: 1 };
    expect(resolveStarryLakeParams(busy, true)).toEqual({
      clarity: 0.55,
      waves: 0.25,
      starlight: 0.55,
      mist: 0.2,
      meteors: resolveStarryLakeParams({ ...busy, meteors: 0 }, true).meteors,
    });

    expect(DEFAULT_STARRY_LAKE_PARAMS.clarity).toBeGreaterThan(0);
  });

  it("lets single meteors fall more often as volume grows", () => {
    expect(meteorRate(1)).toBeGreaterThan(meteorRate(0.5) * 1.5);
    expect(meteorRate(0.5)).toBeGreaterThan(meteorRate(0) * 1.5);
  });

  it("spawns spontaneous meteors, meteor_shower bursts, and freezes at dt=0", () => {
    const sim = new SkySimulation();
    // Advance 12s -> spontaneous meteor spawns
    for (let i = 0; i < 120; i += 1) {
      sim.step(0.1, 0.6, 0);
    }
    const glowBeforeFreeze = sim.currentLanternGlow;
    sim.step(0, 0.9, 1);
    expect(sim.currentLanternGlow).toBe(glowBeforeFreeze);

    // Trigger meteor_shower burst -> spawns multiple meteors and eventually decays to 0
    sim.step(0.05, 0.8, 1.0);
    let peakMeteors = sim.activeMeteorCount;
    for (let i = 0; i < 60; i += 1) {
      sim.step(0.1, 0.8, Math.max(0, 1 - i / 55));
      peakMeteors = Math.max(peakMeteors, sim.activeMeteorCount);
    }
    expect(peakMeteors).toBeGreaterThanOrEqual(2);

    // Let all shower meteors finish cleanly
    for (let i = 0; i < 30; i += 1) {
      sim.step(0.1, 0.6, 0);
    }
    expect(sim.activeMeteorCount).toBe(0);
  });

  it("preserves aspect ratio without distortion across 16:9, 21:9, 32:9, and 9:16 vertical", () => {
    const plate = 16 / 9;
    for (const [aspect, expectWide] of [
      [16 / 9, true],
      [21 / 9, true],
      [32 / 9, true],
      [9 / 16, false],
    ] as const) {
      const fit = coverFit(plate, aspect);
      expect(fit.scale[0]).toBeGreaterThan(0);
      expect(fit.scale[0]).toBeLessThanOrEqual(1);
      expect(fit.scale[1]).toBeGreaterThan(0);
      expect(fit.scale[1]).toBeLessThanOrEqual(1);
      if (expectWide) {
        expect(fit.scale[0]).toBe(1);
      } else {
        expect(fit.scale[1]).toBe(1);
      }
    }
  });
});
