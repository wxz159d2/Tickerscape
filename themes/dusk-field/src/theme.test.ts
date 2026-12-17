import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { Flock, toPicture, type Bird } from "./flock.ts";
import { duskField } from "./index.ts";

const inPicture = (b: Bird) => {
  const { x, y } = toPicture(b.p);
  return b.presence > 0.5 && x > 0 && x < 1600 && y > 0 && y < 900;
};

describe("dusk-field theme", () => {
  it("matches its manifest", () => {
    expect(manifest.params.map((p) => p.name)).toEqual(Object.keys(duskField.defaults));
    expect(manifest.params.map((p) => p.default)).toEqual(Object.values(duskField.defaults));
  });

  it("shows birds most of the time and never loses the flock", () => {
    const flock = new Flock();
    let seen = 0;
    const steps = 30 * 240;
    for (let i = 0; i < steps; i += 1) {
      flock.step(1 / 30, 0.5, 0.35, -1);
      if (flock.birds.filter(inPicture).length >= 5) seen += 1;
    }
    expect(seen / steps).toBeGreaterThan(0.6);
  });

  it("lets a large flock rise and leave within the event", () => {
    const flock = new Flock();
    let peak = 0;
    for (let t = 0; t < duskField.eventSeconds; t += 1 / 30) {
      flock.step(1 / 30, 0.2, 0.35, t);
      peak = Math.max(peak, flock.birds.filter((b) => inPicture(b) && b.p[1] > 6).length);
    }
    expect(peak).toBeGreaterThan(50);
    flock.step(1 / 30, 0.2, 0.35, -1);
    expect(flock.birds.filter((b) => b.presence > 0.1).length).toBeLessThan(20);
  });

  it("stands still while frozen", () => {
    const flock = new Flock();
    const before = JSON.stringify(flock.birds);
    flock.step(0, 1, 1, 3);
    expect(JSON.stringify(flock.birds)).toBe(before);
  });
});
