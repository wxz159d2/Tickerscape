import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { gustAt, gustFront } from "./gust.ts";
import { traveller } from "./index.ts";
import { Petals } from "./petals.ts";

describe("traveller theme", () => {
  it("matches its manifest", () => {
    expect(manifest.params.map((p) => p.name)).toEqual(Object.keys(traveller.defaults));
    expect(manifest.params.map((p) => p.default)).toEqual(Object.values(traveller.defaults));
  });

  it("sweeps the gust from left to right and lets it leave", () => {
    const peak = (x: number) => {
      let best = 0;
      for (let t = 0; t < traveller.eventSeconds; t += 0.05) {
        if (gustAt(x, gustFront(t)) > gustAt(x, gustFront(best))) best = t;
      }
      return best;
    };
    expect(peak(200)).toBeLessThan(peak(1400));
    expect(gustAt(1600, gustFront(traveller.eventSeconds))).toBeLessThan(0.01);
    expect(gustAt(800, gustFront(-1))).toBe(0);
  });

  it("carries petals with the gust and stands still while frozen", () => {
    const petals = new Petals();
    const before = JSON.stringify(petals.petals);
    petals.step(0, 1, 1, 500);
    expect(JSON.stringify(petals.petals)).toBe(before);
    const speed = () => petals.petals.reduce((sum, p) => sum + p.vx, 0);
    const calm = speed();
    for (let i = 0; i < 30; i += 1) petals.step(1 / 30, 0.3, 0.5, 800);
    expect(speed()).toBeGreaterThan(calm * 1.5);
  });
});
