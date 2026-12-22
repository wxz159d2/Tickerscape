import { createImageSet, createLivingTheme } from "@tickerscape/theme-sdk/webgl";
import field from "../assets/field.webp";
import masks from "../assets/masks.webp";
import plantsLeft from "../assets/plants-left.webp";
import plantsRight from "../assets/plants-right.webp";
import { DuskFieldScene } from "./scene.ts";

export interface DuskFieldParams {
  warmth: number;
  wind: number;
  birds: number;
  haze: number;
  seeds: number;
}

/**
 * `masks.webp`: R sky, G plants that move in the wind, B nearness
 * (0 sky, 0.2 hills, 0.3 far field .. 0.85 near field).
 * `plants-left.webp` and `plants-right.webp` stand in front of the field.
 */
export const duskField = createLivingTheme<
  DuskFieldParams,
  "field" | "masks" | "plantsLeft" | "plantsRight"
>({
  name: "dusk-field",
  background: "#3a3440",
  defaults: { warmth: 0.5, wind: 0.35, birds: 0.5, haze: 0.35, seeds: 0.5 },
  still: { warmth: 0.5, wind: 0.25, birds: 0.45, haze: 0.35, seeds: 0.4 },
  images: createImageSet({ field, masks, plantsLeft, plantsRight }),
  eventSeconds: 16,
  create: (gl, images) =>
    new DuskFieldScene(gl, images.field, images.masks, images.plantsLeft, images.plantsRight),
});
