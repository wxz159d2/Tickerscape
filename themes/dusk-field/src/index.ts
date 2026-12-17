import { createImageSet, createLivingTheme } from "@tickerscape/theme-sdk/webgl";
import field from "../assets/field.webp";
import masks from "../assets/masks.webp";
import { DuskFieldScene } from "./scene.ts";

export interface DuskFieldParams {
  warmth: number;
  wind: number;
  birds: number;
  haze: number;
}

/**
 * `masks.webp`: R sky, G plants that move in the wind, B nearness
 * (0 sky, 0.2 hills, 0.3 far field .. 0.85 near field, 1 plants at the lens).
 */
export const duskField = createLivingTheme<DuskFieldParams, "field" | "masks">({
  name: "dusk-field",
  background: "#3a3440",
  defaults: { warmth: 0.5, wind: 0.35, birds: 0.5, haze: 0.35 },
  still: { warmth: 0.5, wind: 0.25, birds: 0.45, haze: 0.35 },
  images: createImageSet({ field, masks }),
  eventSeconds: 16,
  create: (gl, images) => new DuskFieldScene(gl, images.field, images.masks),
});
