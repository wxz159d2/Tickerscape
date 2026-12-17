import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { deepReef } from "./index.ts";
import { Jellies, squeezeAt, toPicture } from "./jelly.ts";

describe("deep-reef theme", () => {
  it("matches its manifest", () => {
    expect(manifest.params.map((p) => p.name)).toEqual(Object.keys(deepReef.defaults));
    expect(manifest.params.map((p) => p.default)).toEqual(Object.values(deepReef.defaults));
  });

  it("squeezes quickly and opens slowly", () => {
    expect(squeezeAt(0)).toBeCloseTo(0);
    expect(squeezeAt(0.28)).toBeCloseTo(1);
    expect(squeezeAt(0.999)).toBeLessThan(0.01);
  });

  it("keeps every jellyfish in the water above the reef for minutes", () => {
    for (const swell of [0.1, 1]) {
      const jellies = new Jellies();
      for (let i = 0; i < 20 * 120; i += 1) {
        jellies.step(1 / 20, 1, swell, -1, 0.5);
        if (i % 150 !== 0) continue;
        for (const j of jellies.all) {
          const { x, y } = toPicture(...j.p);
          expect(x).toBeGreaterThan(-150);
          expect(x).toBeLessThan(1750);
          expect(y).toBeGreaterThan(0);
          expect(y).toBeLessThan(520);
          expect(Number.isFinite(j.nodes[30])).toBe(true);
        }
      }
    }
  }, 20_000);

  it("lights up the near ones first and stands still while frozen", () => {
    const jellies = new Jellies();
    const near = jellies.all.at(-1)!;
    const far = jellies.all[0]!;
    for (let t = 0; t < 1.2; t += 1 / 30) jellies.step(1 / 30, 1, 0.3, t, 0.5);
    expect(near.glow).toBeGreaterThan(far.glow * 2);
    const before = JSON.stringify(jellies.all);
    jellies.step(0, 0, 1, 3, 1);
    expect(JSON.stringify(jellies.all)).toBe(before);
  });
});
