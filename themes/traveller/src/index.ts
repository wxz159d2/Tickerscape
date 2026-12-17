import { createImageSet, createLivingTheme } from "@tickerscape/theme-sdk/webgl";
import hill from "../assets/hill.webp";
import masks from "../assets/masks.webp";
import { GUST_SECONDS } from "./gust.ts";
import { TravellerScene } from "./scene.ts";

export interface TravellerParams {
  warmth: number;
  wind: number;
  sparkle: number;
  clouds: number;
}

/**
 * `hill.webp` has no painted petals or golden flecks; the live ones replace them.
 * `masks.webp`: R loose cloth and hair, G grass and stalks, B nearness
 * (0 sky, 0.25 far hills, 0.45 ridge, 0.65 tree line, 1 hill and traveller).
 */
export const traveller = createLivingTheme<TravellerParams, "hill" | "masks">({
  name: "traveller",
  background: "#24364f",
  defaults: { warmth: 0.5, wind: 0.35, sparkle: 0.55, clouds: 0.35 },
  still: { warmth: 0.5, wind: 0.25, sparkle: 0.5, clouds: 0.35 },
  images: createImageSet({ hill, masks }),
  eventSeconds: GUST_SECONDS,
  create: (gl, images) => new TravellerScene(gl, images.hill, images.masks),
});
