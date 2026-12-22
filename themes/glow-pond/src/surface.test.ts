import { describe, expect, it } from "vitest";
import { MAX_LEAVES, RINGS, STRIDERS, Surface } from "./surface.ts";

function run(surface: Surface, seconds: number, ripples: number) {
  let rings = 0;
  for (let i = 0; i < seconds * 30; i += 1) {
    surface.step(1 / 30, 0.3, ripples);
    rings += surface.rings.filter((r) => r.age === 0).length;
    expect(surface.rings.length).toBeLessThanOrEqual(RINGS);
    expect(surface.leaves.length).toBeLessThanOrEqual(MAX_LEAVES);
  }
  return rings;
}

describe("pond surface", () => {
  it("is touched more often as volume grows", () => {
    const quiet = run(new Surface(), 60, 0);
    const busy = run(new Surface(), 60, 1);
    expect(quiet).toBeLessThan(25);
    expect(busy).toBeGreaterThan(quiet * 3);
    const surface = new Surface();
    run(surface, 20, 1);
    expect(surface.striders.filter((s) => s.presence > 0.9)).toHaveLength(STRIDERS);
  });
});
