import { SURGE_SECONDS } from "@tickerscape/theme-sdk/webgl";
import { describe, expect, it } from "vitest";
import { STREAM_FLIES, streamAt } from "./stream.ts";
import { toPicture } from "./swarm.ts";

describe("firefly stream", () => {
  it("is empty without a surge and at both ends of one", () => {
    expect(streamAt(-1)).toHaveLength(0);
    expect(streamAt(0)).toHaveLength(0);
    expect(streamAt(SURGE_SECONDS - 0.05).every((f) => f.light < 0.1)).toBe(true);
  });

  it("fills up in the middle", () => {
    const flies = streamAt(4.5);
    expect(flies.length).toBeGreaterThan(STREAM_FLIES * 0.7);
    expect(flies.length).toBeLessThanOrEqual(STREAM_FLIES);
  });

  it("stays above the water, right of the fox and never jumps", () => {
    let before = new Map<number, { x: number; y: number }>();
    for (let t = 0; t < SURGE_SECONDS; t += 1 / 30) {
      const now = new Map<number, { x: number; y: number }>();
      for (const f of streamAt(t)) {
        const s = toPicture(...f.p);
        expect(f.p[1]).toBeGreaterThan(0);
        expect(s.x).toBeGreaterThan(660);
        const last = before.get(f.seed);
        if (last) expect(Math.hypot(s.x - last.x, s.y - last.y)).toBeLessThan(25);
        now.set(f.seed, s);
      }
      before = now;
    }
  });
});
