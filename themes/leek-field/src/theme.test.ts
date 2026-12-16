import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { generateFieldClumps } from "./blades.ts";
import { resolveLeekParams } from "./index.ts";

describe("leek-field theme", () => {
  it("declares protocol 0 manifest with 4 visual params and sickle_cut event", () => {
    expect(manifest.id).toBe("leek-field");
    expect(manifest.protocol).toBe(0);
    expect(manifest.params.map((p) => p.name)).toEqual(["growth", "wind", "sunlight", "rain"]);
    expect(manifest.events.map((e) => e.name)).toContain("sickle_cut");
  });

  it("locks to neutral sunlit meadow when frozen", () => {
    expect(resolveLeekParams({ growth: 0.05, wind: 0.95, sunlight: 0.1, rain: 0.9 }, true)).toEqual(
      {
        growth: 0.5,
        wind: 0.08,
        sunlight: 0.65,
        rain: 0,
      },
    );
  });

  it("plants depth-sorted leek clumps along terraced furrows keeping upper third clear", () => {
    const clumps = generateFieldClumps();
    expect(clumps.length).toBeGreaterThan(200);
    const variants = new Set<number>();
    for (let i = 0; i < clumps.length; i += 1) {
      const c = clumps[i]!;
      variants.add(c.variant);
      expect(c.y).toBeGreaterThan(0.1);
      expect(c.y).toBeLessThan(0.52);
      if (i > 0) {
        expect(c.depth).toBeGreaterThanOrEqual(clumps[i - 1]!.depth);
      }
    }
    expect(variants.size).toBe(3);
  });
});
