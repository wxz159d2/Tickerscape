import { createImageSet, createLivingTheme } from "@tickerscape/theme-sdk/webgl";
import depth from "../assets/reef-depth.webp";
import reef from "../assets/reef.webp";
import { DeepReefScene } from "./scene.ts";

export interface DeepReefParams {
  light: number;
  swell: number;
  jellies: number;
  murk: number;
  plankton: number;
}

/** `reef-depth.webp`: R distance on a log scale, 1.5 m to 36 m. */
export const deepReef = createLivingTheme<DeepReefParams, "reef" | "depth">({
  name: "deep-reef",
  background: "#04202f",
  defaults: { light: 0.5, swell: 0.35, jellies: 0.5, murk: 0.3, plankton: 0.5 },
  still: { light: 0.5, swell: 0.25, jellies: 0.45, murk: 0.3, plankton: 0.45 },
  images: createImageSet({ reef, depth }),
  eventSeconds: 11,
  create: (gl, images) => new DeepReefScene(gl, images.reef, images.depth),
});
