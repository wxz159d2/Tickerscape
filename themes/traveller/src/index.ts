import { createImageSet, createLivingTheme } from "@tickerscape/theme-sdk/webgl";
import bg from "../assets/bg.webp";
import masks from "../assets/masks.webp";
import figure from "../assets/traveller.webp";
import { GUST_SECONDS } from "./gust.ts";
import { TravellerScene } from "./scene.ts";

export interface TravellerParams {
  warmth: number;
  wind: number;
  sparkle: number;
  clouds: number;
}

/**
 * Multi-layer Live2D-style composition:
 * - `bg.webp`: cleanly inpainted landscape plate (zero background UV warping).
 * - `traveller.webp`: transparent RGBA cutout rigged on a deformable 2D triangle mesh.
 * - `masks.webp`: B channel stores hill/ridge depth for sea-of-clouds and particle occlusion.
 */
export const traveller = createLivingTheme<TravellerParams, "bg" | "figure" | "masks">({
  name: "traveller",
  background: "#24364f",
  defaults: { warmth: 0.5, wind: 0.35, sparkle: 0.55, clouds: 0.35 },
  still: { warmth: 0.5, wind: 0.25, sparkle: 0.5, clouds: 0.35 },
  images: createImageSet({ bg, figure, masks }),
  eventSeconds: GUST_SECONDS,
  create: (gl, images) => new TravellerScene(gl, images.bg, images.figure, images.masks),
});
