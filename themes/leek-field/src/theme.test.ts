import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { BLADE_FLOATS, buildLeekBlades, buildMeadowParticles } from "./blades.ts";
import { resolveLeekParams } from "./index.ts";

describe("leek-field theme", () => {
  it("declares protocol 0 manifest with 5 visual params and sickle_cut event", () => {
    expect(manifest.id).toBe("leek-field");
    expect(manifest.protocol).toBe(0);
    expect(manifest.params.map((p) => p.name)).toEqual([
      "growth",
      "wind",
      "sunlight",
      "rain",
      "insects",
    ]);
    expect(manifest.events.map((e) => e.name)).toContain("sickle_cut");
  });

  it("locks to neutral sunlit meadow when frozen", () => {
    const crash = { growth: 0.05, wind: 0.95, sunlight: 0.1, rain: 0.9, insects: 1 };
    expect(resolveLeekParams(crash, true)).toEqual({
      growth: 0.5,
      wind: 0.08,
      sunlight: 0.65,
      rain: 0,
      insects: resolveLeekParams({ ...crash, insects: 0 }, true).insects,
    });
  });

  it("builds stratified 3D chive blades across low/medium/high quality tiers and meadow particles", () => {
    const { data, rings } = buildLeekBlades();
    let first = 0;
    for (const ring of rings) {
      expect(ring.first).toBe(first);
      expect(ring.counts.medium).toBeGreaterThan(ring.counts.low);
      expect(ring.counts.high).toBeGreaterThanOrEqual(ring.counts.medium);
      // In a tall field only the core is drawn, so it must be a whole prefix.
      expect([ring.counts.low, ring.counts.medium]).toContain(ring.core);
      first += ring.counts.high;
    }
    expect(data.length).toBe(first * BLADE_FLOATS);
    expect(rings.reduce((n, ring) => n + ring.counts.low, 0)).toBeGreaterThan(25_000);

    const particles = buildMeadowParticles();
    expect(particles.counts.low).toBeLessThan(particles.counts.medium);
    expect(particles.counts.medium).toBeLessThan(particles.counts.high);
  });

  it("plants only what the screen can show, without moving any blade", () => {
    const wide = buildLeekBlades();
    const normal = buildLeekBlades(16 / 9);
    expect(normal.data.length).toBeLessThan(wide.data.length * 0.65);
    const known = new Set<string>();
    for (let i = 0; i < wide.data.length; i += BLADE_FLOATS)
      known.add(`${wide.data[i]},${wide.data[i + 1]}`);
    for (let i = 0; i < normal.data.length; i += BLADE_FLOATS * 97) {
      expect(known.has(`${normal.data[i]},${normal.data[i + 1]}`)).toBe(true);
    }
  });
});
