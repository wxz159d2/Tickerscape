import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { ReefSimulation, schoolShare, seabedHeight } from "./boids.ts";
import { resolveAquariumParams } from "./index.ts";

describe("aquarium theme", () => {
  it("declares protocol 0 manifest with 5 visual params and feeding_frenzy event", () => {
    expect(manifest.id).toBe("aquarium");
    expect(manifest.protocol).toBe(0);
    expect(manifest.params.map((p) => p.name)).toEqual([
      "activity",
      "buoyancy",
      "bubbles",
      "clarity",
      "school",
    ]);
    expect(manifest.events.map((e) => e.name)).toContain("feeding_frenzy");
  });

  it("locks to calm mid-depth aquarium when frozen", () => {
    expect(
      resolveAquariumParams(
        { activity: 0.95, buoyancy: 0.05, bubbles: 0.95, clarity: 0.1, school: 1 },
        true,
      ),
    ).toEqual({
      activity: 0.12,
      buoyancy: 0.5,
      bubbles: 0.18,
      clarity: 0.65,
      school: resolveAquariumParams(
        { activity: 0, buoyancy: 0, bubbles: 0, clarity: 0, school: 0 },
        true,
      ).school,
    });
  });

  it("grows the small school with volume and gathers it into a column in a surge", () => {
    expect(schoolShare(0)).toBeLessThan(0.1);
    expect(schoolShare(1)).toBeCloseTo(1);
    const shown = (sim: ReefSimulation) => sim.fish.filter((f) => f.shown > 0.5);
    const quiet = new ReefSimulation(11);
    const busy = new ReefSimulation(11);
    for (let i = 0; i < 300; i += 1) {
      quiet.step(1 / 30, 0.4, 0.5, 0, 0);
      busy.step(1 / 30, 0.4, 0.5, 0, 1);
    }
    expect(shown(busy).length).toBeGreaterThan(shown(quiet).length + 120);

    for (let i = 0; i < 150; i += 1) quiet.step(1 / 30, 0.4, 0.5, 0, 0, i / 30);
    const school = quiet.fish.slice(quiet.fishCounts.high).filter((f) => f.shown > 0.5);
    expect(school.length).toBeGreaterThan(150);
    const near = school.filter((f) => Math.abs(f.p[0]) < 0.8);
    expect(near.length).toBeGreaterThan(school.length * 0.85);

    const out = new Float32Array(quiet.fish.length * 12);
    const drawn = quiet.packFish(out, [1, 1, 1], "high");
    expect(drawn).toBeLessThanOrEqual(quiet.fish.length);
    expect(out.every(Number.isFinite)).toBe(true);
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
