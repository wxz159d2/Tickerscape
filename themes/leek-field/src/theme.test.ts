import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { activeBladeCount, generateFieldBlades, hillsideHorizonY } from "./blades.ts";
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

  it("generates depth-sorted blades under the hillside contour and scales density with growth", () => {
    const blades = generateFieldBlades(600);
    expect(blades.length).toBe(600);
    for (let i = 1; i < blades.length; i += 1) {
      expect(blades[i]!.depth).toBeGreaterThanOrEqual(blades[i - 1]!.depth);
      expect(blades[i]!.y).toBeLessThanOrEqual(hillsideHorizonY(blades[i]!.x) + 0.02);
    }
    expect(activeBladeCount(2000, 1)).toBeGreaterThan(activeBladeCount(2000, 0));
  });
});
