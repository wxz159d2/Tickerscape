import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { resolveAquariumParams } from "./index.ts";

describe("aquarium theme", () => {
  it("declares protocol 0 manifest with 4 visual params and feeding_frenzy event", () => {
    expect(manifest.id).toBe("aquarium");
    expect(manifest.protocol).toBe(0);
    expect(manifest.params.map((p) => p.name)).toEqual([
      "activity",
      "buoyancy",
      "bubbles",
      "clarity",
    ]);
    expect(manifest.events.map((e) => e.name)).toContain("feeding_frenzy");
  });

  it("locks to calm mid-depth aquarium when frozen", () => {
    expect(
      resolveAquariumParams({ activity: 0.95, buoyancy: 0.05, bubbles: 0.95, clarity: 0.1 }, true),
    ).toEqual({
      activity: 0.1,
      buoyancy: 0.5,
      bubbles: 0.15,
      clarity: 0.65,
    });
  });
});
