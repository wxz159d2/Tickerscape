import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { Fox } from "./fox.ts";
import { glowPond } from "./index.ts";
import { bloomOf, LILIES } from "./scene.ts";
import { Swarm, toPicture } from "./swarm.ts";

describe("glow-pond theme", () => {
  it("matches its manifest", () => {
    expect(manifest.params.map((p) => p.name)).toEqual(Object.keys(glowPond.defaults));
    expect(manifest.params.map((p) => p.default)).toEqual(Object.values(glowPond.defaults));
  });

  it("keeps fireflies above the water and the fox's friend in view", () => {
    const swarm = new Swarm();
    for (let i = 0; i < 1800; i += 1) swarm.step(1 / 30, 1, 1);
    for (const fly of swarm.flies) {
      expect(fly.p[1]).toBeGreaterThan(0);
      expect(Math.abs(fly.p[0])).toBeLessThan(40);
    }
    const friend = toPicture(...swarm.friend.p);
    expect(friend.x).toBeGreaterThan(600);
    expect(friend.x).toBeLessThan(800);
  });

  it("stands still while frozen", () => {
    const swarm = new Swarm();
    const fox = new Fox();
    const before = JSON.stringify([swarm.flies, fox]);
    swarm.step(0, 1, 1);
    fox.step(0, 700, 400);
    expect(JSON.stringify([swarm.flies, fox])).toBe(before);
  });

  it("opens the lilies one after another and closes them in time", () => {
    expect(bloomOf(0, 1)).toBeGreaterThan(bloomOf(2, 1));
    LILIES.forEach((_, i) => expect(bloomOf(i, glowPond.eventSeconds)).toBe(0));
  });
});
