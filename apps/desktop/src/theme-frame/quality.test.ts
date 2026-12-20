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

describe("QualityGovernor with GPU time", () => {
  /** A GPU whose frame time follows the number of pixels; returns the scales it went through. */
  const drive = (g: QualityGovernor, frames: number, fullMs: number) => {
    const scales: number[] = [];
    for (let i = 0; i < frames; i += 1) {
      if (g.record(1 / 30, 30, fullMs * g.scale ** 2)) scales.push(g.scale);
    }
    return scales;
  };

  it("lowers the resolution of heavy scenes that still hold the frame rate", () => {
    const g = new QualityGovernor();
    expect(drive(g, 3000, 18)).toEqual([0.8]);
  });

  it("leaves light scenes alone", () => {
    expect(drive(new QualityGovernor(), 3000, 11)).toEqual([]);
  });

  it("keeps a watchable resolution when the budget is out of reach", () => {
    const g = new QualityGovernor();
    drive(g, 3000, 200);
    expect(g.scale).toBe(0.6);
  });

  it("keeps the resolution the user chose", () => {
    const g = new QualityGovernor();
    for (const [choice, scale] of [
      ["high", 1],
      ["medium", 0.8],
      ["low", 0.6],
    ] as const) {
      g.setChoice(choice);
      expect(g.scale).toBe(scale);
      expect(drive(g, 2000, 18)).toEqual([]);
      expect(drive(g, 2000, 2)).toEqual([]);
    }
    run(g, 200, 0.08);
    expect(g.scale).toBe(0.45);
    g.setChoice("auto");
    expect(g.scale).toBe(1);
  });

  it("recovers once the load is gone", () => {
    const g = new QualityGovernor();
    drive(g, 500, 18);
    expect(drive(g, 1000, 6)).toEqual([1]);
  });

  it("tries less often when going back up keeps failing", () => {
    const g = new QualityGovernor();
    // Cheap at the lower step but too expensive at full size, more than pixels explain.
    const changes: number[] = [];
    for (let i = 0; i < 20_000; i += 1) {
      if (g.record(1 / 30, 30, g.scale === 1 ? 20 : 3)) changes.push(i);
    }
    expect(changes.length).toBeLessThan(20);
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
