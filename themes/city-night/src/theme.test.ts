import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { resolveCityParams } from "./index.ts";

describe("city-night theme", () => {
  it("declares protocol 0 manifest with 4 visual params and fireworks event", () => {
    expect(manifest.id).toBe("city-night");
    expect(manifest.protocol).toBe(0);
    expect(manifest.params.map((p) => p.name)).toEqual(["lights", "traffic", "skyGlow", "fog"]);
    expect(manifest.events.map((e) => e.name)).toContain("fireworks");
  });

  it("halts traffic and locks neutral glow when frozen", () => {
    expect(resolveCityParams({ lights: 0.95, traffic: 0.9, skyGlow: 0.9, fog: 0.8 }, true)).toEqual(
      {
        lights: 0.5,
        traffic: 0,
        skyGlow: 0.45,
        fog: 0.12,
      },
    );
  });
});
