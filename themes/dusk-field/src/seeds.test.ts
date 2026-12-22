import { describe, expect, it } from "vitest";
import { DRIFTING, Seeds } from "./seeds.ts";

const seen = (seeds: Seeds) => seeds.all.reduce((n, s) => n + s.presence, 0);

describe("dandelion seeds", () => {
  it("drift in larger numbers as volume grows and never jump", () => {
    const seeds = new Seeds();
    const run = (amount: number) => {
      for (let i = 0; i < 600; i += 1) {
        const before = seeds.all.map((s) => s.x);
        seeds.step(1 / 30, amount, 0.4, -1);
        // A seed leaving on the right comes back on the left, outside the picture.
        const jumps = seeds.all
          .slice(0, DRIFTING)
          .filter((s, k) => Math.abs(s.x - before[k]!) > 20 && before[k]! < 1650);
        expect(jumps).toEqual([]);
      }
      return seen(seeds);
    };
    const quiet = run(0);
    expect(quiet).toBeLessThan(8);
    expect(run(1)).toBeGreaterThan(quiet + 150);
  });

  it("rise from the field in a surge and are gone when it ends", () => {
    const seeds = new Seeds();
    for (let i = 0; i < 120; i += 1) seeds.step(1 / 30, 0, 0.4, i / 30);
    expect(seeds.all.slice(DRIFTING).filter((s) => s.presence > 0.5).length).toBeGreaterThan(60);
    seeds.step(1 / 30, 0, 0.4, 9.99);
    expect(Math.max(...seeds.all.slice(DRIFTING).map((s) => s.presence))).toBeLessThan(0.05);
  });
});
