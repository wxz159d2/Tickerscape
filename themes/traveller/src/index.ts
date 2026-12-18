import { createImageSet, createLivingTheme } from "@tickerscape/theme-sdk/webgl";
import bg from "../assets/bg.webp";
import foreground from "../assets/foreground.webp";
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
 * Three-layer Live2D-style composition:
 * - `bg.webp`: cleanly inpainted landscape plate (zero background UV warping).
 * - `traveller.webp`: grass-free transparent RGBA cutout of the traveller & lantern on a deformable mesh.
 * - `foreground.webp`: independent foreground wildflowers & grass tufts drawn over the cloak hem.
 * - `masks.webp`: computed from `bg.webp`; G = hillside grass mask, B = scene depth for clouds & particles.
 */
export const traveller = createLivingTheme<TravellerParams, "bg" | "figure" | "foreground" | "masks">({
  name: "traveller",
  background: "#24364f",
  defaults: { warmth: 0.5, wind: 0.35, sparkle: 0.55, clouds: 0.35 },
  still: { warmth: 0.5, wind: 0.25, sparkle: 0.5, clouds: 0.35 },
  images: createImageSet({ bg, figure, foreground, masks }),
  eventSeconds: GUST_SECONDS,
  create: (gl, images) =>
    new TravellerScene(gl, images.bg, images.figure, images.foreground, images.masks),
});
