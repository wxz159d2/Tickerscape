import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { ReefSimulation, WRAP_MARGIN } from "./boids.ts";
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

  it("steers boids fish school higher under high buoyancy and lower under low buoyancy", () => {
    const high = new ReefSimulation(30, 10, 10);
    const low = new ReefSimulation(30, 10, 10);
    for (let i = 0; i < 120; i += 1) {
      high.step(1 / 30, 0.5, 0.95, 0.4, 0);
      low.step(1 / 30, 0.5, 0.05, 0.4, 0);
    }
    const meanHigh = high.fish.reduce((s, f) => s + f.y, 0) / high.fish.length;
    const meanLow = low.fish.reduce((s, f) => s + f.y, 0) / low.fish.length;
    expect(meanHigh).toBeGreaterThan(meanLow + 0.15);
    for (const f of high.fish) {
      expect(Number.isFinite(f.x) && Number.isFinite(f.y)).toBe(true);
      expect(f.yaw).toBeGreaterThanOrEqual(-1);
      expect(f.yaw).toBeLessThanOrEqual(1);
      expect(f.variant === 0 || f.variant === 1 || f.variant === 2).toBe(true);
    }
  });

  it("interpolates yaw smoothly instead of snapping when fish reverse direction", () => {
    const sim = new ReefSimulation(1, 0, 0);
    const fish = sim.fish[0]!;
    fish.vx = 0.08;
    fish.yaw = 1;
    fish.basinRoamer = true;
    fish.x = 0.92;
    let sawIntermediateYaw = false;
    for (let i = 0; i < 90; i += 1) {
      sim.step(1 / 30, 0.5, 0.5, 0.3, 0);
      if (Math.abs(fish.yaw) < 0.7) {
        sawIntermediateYaw = true;
        break;
      }
    }
    expect(sawIntermediateYaw).toBe(true);
  });

  it("wraps fish off-screen beyond [0, 1] so they never pop at viewport edges", () => {
    const sim = new ReefSimulation(1, 0, 0);
    const fish = sim.fish[0]!;
    fish.basinRoamer = false;
    fish.x = 0.99;
    fish.vx = 0.12;
    sim.step(0.25, 0.5, 0.5, 0.3, 0);
    // Should smoothly swim past x = 1.0 into the off-screen margin instead of wrapping at 1.0
    expect(fish.x).toBeGreaterThan(1.0);
    expect(fish.x).toBeLessThanOrEqual(1 + WRAP_MARGIN);

    fish.x = 1 + WRAP_MARGIN - 0.01;
    fish.vx = 0.12;
    sim.step(0.25, 0.5, 0.5, 0.3, 0);
    // Once past 1 + WRAP_MARGIN, re-enters off-screen on the left (< 0)
    expect(fish.x).toBeLessThan(0);
    expect(fish.x).toBeGreaterThanOrEqual(-WRAP_MARGIN);
  });
});
