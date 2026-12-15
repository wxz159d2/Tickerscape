import { describe, expect, it } from "vitest";
import { canvasSize, QualityGovernor } from "./quality.ts";

const run = (g: QualityGovernor, frames: number, dt: number, fps = 30) => {
  let changes = 0;
  for (let i = 0; i < frames; i += 1) if (g.record(dt, fps)) changes += 1;
  return changes;
};

describe("QualityGovernor", () => {
  it("keeps full resolution while the frame rate holds", () => {
    const g = new QualityGovernor();
    expect(run(g, 600, 1 / 29)).toBe(0);
    expect(run(g, 600, 1 / 10, 10)).toBe(0);
    expect(g.scale).toBe(1);
  });

  it("steps down under sustained load but not below the last step", () => {
    const g = new QualityGovernor();
    expect(run(g, 60, 0.08)).toBe(0);
    expect(run(g, 60, 0.08)).toBe(1);
    expect(g.scale).toBe(0.8);
    run(g, 2000, 0.08);
    expect(g.scale).toBe(0.45);
  });

  it("does not mistake pauses for slowness", () => {
    const g = new QualityGovernor();
    run(g, 60, 1 / 30);
    expect(run(g, 200, 5)).toBe(0);
    expect(run(g, 200, 0.08, 0)).toBe(0);
  });
});

describe("canvasSize", () => {
  it("uses device pixels up to the limit", () => {
    expect(canvasSize(1920, 1080, 1, 1)).toEqual([1920, 1080]);
    expect(canvasSize(1280, 720, 1.5, 1)).toEqual([1920, 1080]);
    expect(canvasSize(1920, 1080, 2, 1)).toEqual([2560, 1440]);
    expect(canvasSize(1920, 1080, 1, 0.6)).toEqual([1152, 648]);
    expect(canvasSize(0, 0, 1, 1)).toEqual([1, 1]);
  });
});
