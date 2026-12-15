import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import type { QuadBatch } from "./gl.ts";
import { rainAmount, resolveCityParams } from "./index.ts";
import { LIGHT_CAPACITY, MovingLights } from "./lights.ts";
import { coverFit, toCanvas } from "./plate.ts";
import { DROP_COUNT, MAX_RADIUS, Water } from "./water.ts";

describe("city-night theme", () => {
  it("declares protocol 0 manifest with 4 visual params and fireworks event", () => {
    expect(manifest.id).toBe("city-night");
    expect(manifest.protocol).toBe(0);
    expect(manifest.params.map((p) => p.name)).toEqual(["lights", "traffic", "skyGlow", "fog"]);
    expect(manifest.events.map((e) => e.name)).toContain("fireworks");
  });

  it("halts traffic and locks neutral glow when frozen", () => {
    const busy = { lights: 0.95, traffic: 0.9, skyGlow: 0.9, fog: 0.8 };
    expect(resolveCityParams(busy, true)).toEqual({
      lights: 0.5,
      traffic: 0,
      skyGlow: 0.45,
      fog: 0.12,
    });
  });

  it("rains harder when the market falls or fog rises", () => {
    const base = { lights: 0.5, traffic: 0.5, skyGlow: 0.5, fog: 0.2 };
    expect(rainAmount({ ...base, skyGlow: 0 })).toBeGreaterThan(rainAmount(base));
    expect(rainAmount({ ...base, fog: 1 })).toBeGreaterThan(rainAmount(base));
    expect(rainAmount({ ...base, skyGlow: 0, fog: 1 })).toBe(1);
  });

  it("fits every light into the batch at the busiest moment", () => {
    const lights = new MovingLights(0.61, 0.325);
    let count = 0;
    let valid = true;
    const batch = {
      reset: () => {
        count = 0;
      },
      push: (...v: number[]) => {
        valid &&= v.length === 8 && v.every(Number.isFinite);
        count += 1;
      },
    } as unknown as QuadBatch;
    for (let i = 0; i < 100; i += 1) {
      lights.advance(1 / 30, 1);
      lights.fill(batch, 1, 1 - i / 100);
      expect(count).toBeLessThanOrEqual(LIGHT_CAPACITY);
    }
    expect(valid).toBe(true);
  });

  it("keeps the vanishing point on the street when the picture is cropped", () => {
    expect(coverFit(16 / 9, 16 / 9)).toEqual([1, 1]);
    const wide = coverFit(16 / 9, 21 / 9);
    expect(wide[0]).toBe(1);
    expect(wide[1]).toBeCloseTo(16 / 21);
    const [x, y] = toCanvas([0.61, 0.325], wide);
    expect(x).toBeCloseTo(0.61);
    expect((y - 0.5) * wide[1] + 0.5).toBeCloseTo(0.325);
  });

  it("keeps a stable number of finite drops through a minute of heavy rain", () => {
    const water = new Water(16 / 9);
    for (let i = 0; i < 600; i += 1) water.advance(0.1, 1);
    expect(water.drops).toHaveLength(DROP_COUNT);
    const broken = water.drops.filter(
      (d) => !Number.isFinite(d.x + d.y + d.stretch) || !(d.r > 0 && d.r <= MAX_RADIUS),
    );
    expect(broken).toEqual([]);
  });
});
