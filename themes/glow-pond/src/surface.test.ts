import { describe, expect, it } from "vitest";
import { MAX_LEAVES, RINGS, STRIDERS, Surface } from "./surface.ts";

function run(surface: Surface, seconds: number, ripples: number, surging = false) {
  let rings = 0;
  let leaves = 0;
  for (let i = 0; i < seconds * 30; i += 1) {
    surface.step(1 / 30, 0.3, ripples, surging ? i / 30 : -1);
    rings += surface.rings.filter((r) => r.age === 0).length;
    leaves = Math.max(leaves, surface.leaves.length);
    expect(surface.rings.length).toBeLessThanOrEqual(RINGS);
    expect(surface.leaves.length).toBeLessThanOrEqual(MAX_LEAVES);
  }
  return { rings, leaves };
}

describe("pond surface", () => {
  it("is touched more often as volume grows", () => {
    const quiet = run(new Surface(), 60, 0);
    const busy = run(new Surface(), 60, 1);
    expect(quiet.rings).toBeLessThan(25);
    expect(busy.rings).toBeGreaterThan(quiet.rings * 3);
    const surface = new Surface();
    run(surface, 20, 1);
    expect(surface.striders.filter((s) => s.presence > 0.9)).toHaveLength(STRIDERS);
  });

  it("gets a shower of leaves in a surge, once", () => {
    const surface = new Surface();
    expect(run(surface, 10, 0, true).leaves).toBeGreaterThan(15);
    run(surface, 40, 0);
    expect(surface.leaves.length).toBeLessThan(4);
  });
});
