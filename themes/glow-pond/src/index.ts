import { createImageSet, createLivingTheme } from "@tickerscape/theme-sdk/webgl";
import foxLog from "../assets/fox-log.webp";
import masks from "../assets/masks.webp";
import pond from "../assets/pond.webp";
import trunkLeft from "../assets/trunk-left.webp";
import trunkRight from "../assets/trunk-right.webp";
import { GlowPondScene } from "./scene.ts";

export interface GlowPondParams {
  warmth: number;
  breeze: number;
  fireflies: number;
  mist: number;
}

/**
 * Multi-layer painting split (per docs/conventions/layer-extraction.md):
 * - `pond.webp`: 2560x1440 RGB clean background plate (moonlit sky, distant forest,
 *   open water, water lilies & lily pads; fox, log, and near framing trunks inpainted out).
 * - `trunk-left.webp`: tight-cropped RGBA near left framing tree trunk, roots, and canopy.
 * - `trunk-right.webp`: tight-cropped RGBA near right framing willow trunk, roots, and fronds.
 * - `fox-log.webp`: tight-cropped RGBA foreground fox, mossy fallen log, and lower-left ferns.
 * - `masks.webp`: 2560x1440 lossless RGB packed masks aligned to `pond.webp`:
 *     - R: open pond water (extending seamlessly behind the removed fox & mossy log).
 *     - G: unused (0); foliage sway runs via MeshGrid vertex deformation on trunk layers.
 *     - B: background depth (0.0 sky, 0.30 distant forest/shoreline, 1.0 bottom-right reeds).
 */
export const glowPond = createLivingTheme<
  GlowPondParams,
  "pond" | "masks" | "foxLog" | "trunkLeft" | "trunkRight"
>({
  name: "glow-pond",
  background: "#0b1a26",
  defaults: { warmth: 0.5, breeze: 0.35, fireflies: 0.55, mist: 0.35 },
  still: { warmth: 0.5, breeze: 0.25, fireflies: 0.5, mist: 0.35 },
  images: createImageSet({ pond, masks, foxLog, trunkLeft, trunkRight }),
  eventSeconds: 11,
  create: (gl, images) =>
    new GlowPondScene(gl, images.pond, images.masks, images.foxLog, images.trunkLeft, images.trunkRight),
});
