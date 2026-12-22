import { describe, expect, it } from "vitest";
import { birdCount, Birds, CIRCLING } from "./birds.ts";

describe("birds over the valley", () => {
  it("circle in larger numbers as volume grows", () => {
    expect(birdCount(0)).toBeLessThan(3);
    expect(birdCount(1)).toBe(CIRCLING);
    const birds = new Birds();
    for (let i = 0; i < 600; i += 1) birds.step(1 / 30, 1, -1);
    expect(birds.all.filter((b) => b.presence > 0.9)).toHaveLength(CIRCLING);
  });

  it("rise behind the hills in a surge and stay clear of the traveller's face", () => {
    const birds = new Birds();
    for (let i = 0; i < 300; i += 1) {
      birds.step(1 / 30, 0, i / 30);
      // The head is about 1090-1250 across and starts 295 from the top.
      const over = birds.all.filter(
        (b) => b.presence > 0.1 && b.x > 1080 && b.x < 1260 && b.y > 285,
      );
      expect(over).toEqual([]);
    }
    birds.step(1 / 30, 0, -1);
    expect(birds.all.slice(CIRCLING).every((b) => b.presence === 0)).toBe(true);
  });
});
