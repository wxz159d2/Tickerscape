import { createImageSet, createLivingTheme } from "@tickerscape/theme-sdk/webgl";
import masks from "../assets/masks.webp";
import pond from "../assets/pond.webp";
import { GlowPondScene } from "./scene.ts";

export interface GlowPondParams {
  warmth: number;
  breeze: number;
  fireflies: number;
  mist: number;
}

/**
 * `pond.webp` has no painted insects; the live ones replace them.
 * `masks.webp`: R open water, G leaves that move in the wind, B nearness
 * (0 sky, 0.3 far trees, 0.75 near trunks, 1 fox and log).
 */
export const glowPond = createLivingTheme<GlowPondParams, "pond" | "masks">({
  name: "glow-pond",
  background: "#0b1a26",
  defaults: { warmth: 0.5, breeze: 0.35, fireflies: 0.55, mist: 0.35 },
  still: { warmth: 0.5, breeze: 0.25, fireflies: 0.5, mist: 0.35 },
  images: createImageSet({ pond, masks }),
  eventSeconds: 11,
  create: (gl, images) => new GlowPondScene(gl, images.pond, images.masks),
});
