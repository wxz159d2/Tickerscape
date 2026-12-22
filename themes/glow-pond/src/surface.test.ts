import { describe, expect, it } from "vitest";
import { DIPPERS, dipAt, MAX_LEAVES, RINGS, Surface } from "./surface.ts";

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
  });

  it("rings only where and when a firefly touches the water", () => {
    const surface = new Surface();
    expect(surface.dippers).toHaveLength(DIPPERS);
    const touch = { x: 900, y: 650, drift: 40, seed: 1, age: 2.2, touched: false };
    expect(dipAt(touch).up).toBeCloseTo(0);
    expect(dipAt(touch).x).toBeCloseTo(900);
    expect(dipAt(touch).light).toBe(1);
    expect(dipAt({ ...touch, age: -1 }).light).toBe(0);
    expect(dipAt({ ...touch, age: 4.4 }).light).toBeCloseTo(0);
  });
});
