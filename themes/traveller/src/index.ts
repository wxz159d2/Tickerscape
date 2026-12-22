import { createImageSet, createLivingTheme } from "@tickerscape/theme-sdk/webgl";
import bg from "../assets/bg.webp";
import foreground from "../assets/foreground.webp";
import hill from "../assets/hill.webp";
import masks from "../assets/masks.webp";
import figure from "../assets/traveller.webp";
import { GUST_SECONDS } from "./gust.ts";
import { TravellerScene } from "./scene.ts";

export interface TravellerParams {
  warmth: number;
  wind: number;
  sparkle: number;
  clouds: number;
  birds: number;
}

/**
 * Five-pass layered composition (W08k-3):
 * 1. `bg.webp` (2560x1440 RGB): twilight sky, distant ridges, and misty valley floor + sea of clouds.
 * 2. `hill.webp` (2560x1440 RGBA, color-decontaminated): independent foreground hillside, grass & flowers
 *    drawn cleanly OVER the sea of clouds so clouds shine through fine grass stems with zero fringe.
 * 3. `traveller.webp` (RGBA): grass-free traveller & lantern rigged on a 32x32 deformable mesh.
 * 4. `foreground.webp` (RGBA): independent foreground wildflowers drawn over the lower cloak hem.
 * 5. `masks.webp` (2560x1440 lossless RGB): B channel only = distant mountain/ridge depth.
 */
export const traveller = createLivingTheme<
  TravellerParams,
  "bg" | "hill" | "figure" | "foreground" | "masks"
>({
  name: "traveller",
  background: "#24364f",
  defaults: { warmth: 0.5, wind: 0.35, sparkle: 0.55, clouds: 0.35, birds: 0.5 },
  still: { warmth: 0.5, wind: 0.25, sparkle: 0.5, clouds: 0.35, birds: 0.45 },
  images: createImageSet({ bg, hill, figure, foreground, masks }),
  eventSeconds: GUST_SECONDS,
  create: (gl, images) =>
    new TravellerScene(gl, images.bg, images.hill, images.figure, images.foreground, images.masks),
});
