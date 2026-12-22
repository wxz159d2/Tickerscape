import { describe, expect, it } from "vitest";
import bindings from "../bindings.default.json";
import manifest from "../manifest.json";
import { Currents, dropInterval, streamWeight, STREAMS } from "./currents.ts";
import { DEFAULT_INK_PARAMS, resolveInkParams } from "./index.ts";

const calm = { flow: 0.3, warmth: 0.5, streams: 0.5, bloom: 0, drops: 0, surge: -1 };

describe("ink-flow theme", () => {
  it("declares the params it draws and binds only those", () => {
    expect(manifest.id).toBe("ink-flow");
    expect(manifest.protocol).toBe(0);
    const names = manifest.params.map((p) => p.name);
    expect(names).toEqual(Object.keys(DEFAULT_INK_PARAMS));
    expect(Object.fromEntries(manifest.params.map((p) => [p.name, p.default]))).toEqual(
      DEFAULT_INK_PARAMS,
    );
    for (const b of bindings.bindings) expect(names).toContain(b.param);
  });

  it("shows neutral colours when frozen and repairs broken input", () => {
    const rally = { flow: 1, warmth: 1, streams: 1, glow: 1, drops: 1 };
    const crash = { flow: 1, warmth: 0, streams: 0, glow: 0, drops: 0 };
    expect(resolveInkParams(rally, true)).toEqual(resolveInkParams(crash, true));
    expect(resolveInkParams({ ...rally, warmth: NaN, glow: 7 }, false)).toEqual({
      ...rally,
      warmth: 0.5,
      glow: 1,
    });
  });

  it("adds streams one by one as the market broadens", () => {
    const total = (s: number) =>
      Array.from({ length: STREAMS }, (_, i) => streamWeight(i, s)).reduce((a, b) => a + b, 0);
    expect(total(0)).toBeCloseTo(2.5);
    expect(total(1)).toBeCloseTo(STREAMS);
    expect(total(0.51) - total(0.5)).toBeLessThan(0.05);
  });

  it("keeps streams on screen and free of jumps when the speed changes", () => {
    const currents = new Currents();
    let last = currents.advance(1 / 30, calm).ink[0]!;
    for (let i = 0; i < 2000; i += 1) {
      const { ink } = currents.advance(1 / 30, { ...calm, flow: i % 100 < 50 ? 0 : 1 });
      const dab = ink[0]!;
      expect(Math.hypot(dab.x - last.x, dab.y - last.y)).toBeLessThan(0.02);
      expect(dab.x > 0.1 && dab.x < 0.9 && dab.y > 0.1 && dab.y < 0.9).toBe(true);
      last = dab;
    }
  });

  it("lets ink drop more often with volume, and a whole row in a surge", () => {
    expect(dropInterval(0)).toBeGreaterThan(8);
    expect(dropInterval(1)).toBeLessThan(1);
    const inked = (drops: number, surging: boolean) => {
      const currents = new Currents();
      let dabs = 0;
      for (let i = 0; i < 300; i += 1) {
        const surge = surging ? i / 30 : -1;
        dabs += currents.advance(1 / 30, { ...calm, drops, surge }).ink.length;
      }
      return dabs;
    };
    expect(inked(1, false)).toBeGreaterThan(inked(0, false) + 50);
    expect(inked(0, true)).toBeGreaterThan(inked(0, false) + 80);
  });

  it("blooms once per event", () => {
    const currents = new Currents();
    // A bloom adds 14 jets at once; a drop of ink adds a single one.
    const quiet = currents.advance(1 / 30, calm).force.length + 5;
    let pulse = 1;
    let bursts = 0;
    for (let i = 0; i < 120; i += 1) {
      const { force } = currents.advance(1 / 30, { ...calm, bloom: pulse });
      if (force.length > quiet) bursts += 1;
      pulse = Math.max(0, pulse - 1 / 120);
    }
    expect(bursts).toBeGreaterThan(8);
    expect(bursts).toBeLessThan(20);
  });
});
