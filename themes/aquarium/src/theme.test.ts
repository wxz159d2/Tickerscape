import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { ReefSimulation, seabedHeight } from "./boids.ts";
import { resolveAquariumParams } from "./index.ts";

describe("aquarium theme", () => {
  it("declares protocol 0 manifest with 4 visual params and feeding_frenzy event", () => {
    expect(manifest.id).toBe("aquarium");
    expect(manifest.protocol).toBe(0);
    expect(manifest.params.map((p) => p.name)).toEqual([
      "activity",
      "buoyancy",
      "bubbles",
      "clarity",
    ]);
    expect(manifest.events.map((e) => e.name)).toContain("feeding_frenzy");
  });

  it("locks to calm mid-depth aquarium when frozen", () => {
    expect(
      resolveAquariumParams({ activity: 0.95, buoyancy: 0.05, bubbles: 0.95, clarity: 0.1 }, true),
    ).toEqual({
      activity: 0.12,
      buoyancy: 0.5,
      bubbles: 0.18,
      clarity: 0.65,
    });
  });

  it("steers 3D fish schools higher under high buoyancy and during feeding_frenzy, while avoiding seabed", () => {
    const high = new ReefSimulation(11);
    const low = new ReefSimulation(11);
    for (let i = 0; i < 120; i += 1) {
      high.step(1 / 30, 0.5, 0.95, 0);
      low.step(1 / 30, 0.5, 0.05, 0);
    }
    const meanHigh = high.fish.reduce((s, f) => s + f.p[1], 0) / high.fish.length;
    const meanLow = low.fish.reduce((s, f) => s + f.p[1], 0) / low.fish.length;
    expect(meanHigh).toBeGreaterThan(meanLow + 0.15);

    // Every fish stays above the seabed contour and at valid finite 3D coordinates.
    for (const f of low.fish) {
      expect(Number.isFinite(f.p[0]) && Number.isFinite(f.p[1]) && Number.isFinite(f.p[2])).toBe(
        true,
      );
      expect(f.p[1]).toBeGreaterThanOrEqual(seabedHeight(f.p[0], f.p[2]) + 0.05);
    }

    // feeding_frenzy draws fish upward toward the surface
    const feeding = new ReefSimulation(11);
    const beforeFeedY = feeding.fish.reduce((s, f) => s + f.p[1], 0) / feeding.fish.length;
    for (let i = 0; i < 120; i += 1) {
      feeding.step(1 / 30, 0.6, 0.5, 1.0);
    }
    const duringFeedY = feeding.fish.reduce((s, f) => s + f.p[1], 0) / feeding.fish.length;
    expect(duringFeedY).toBeGreaterThan(beforeFeedY + 0.25);
  });

  it("stratifies fish and particle counts across low/medium/high quality tiers and freezes at dt=0", () => {
    const sim = new ReefSimulation(11);
    expect(sim.fishCounts.low).toBeLessThan(sim.fishCounts.medium);
    expect(sim.fishCounts.medium).toBeLessThan(sim.fishCounts.high);
    expect(sim.dustCounts.low).toBeLessThan(sim.dustCounts.high);

    const snap = sim.fish.map((f) => [...f.p, f.phase]);
    sim.step(0, 1, 1, 1);
    expect(sim.fish.map((f) => [...f.p, f.phase])).toEqual(snap);
  });
});
