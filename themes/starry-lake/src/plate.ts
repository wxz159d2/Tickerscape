// Bundled artwork for starry-lake (ADR 0014 & ADR 0019):
// 2560x1440 background plate, 2560x1440 lossless masks, boat sprite, and tight-cropped
// edge-padded foreground pine & reed layers.
import boatUrl from "../assets/boat.webp";
import plateUrl from "../assets/lake-plate.webp";
import masksUrl from "../assets/masks.webp";
import pinesLeftUrl from "../assets/pines-left.webp";
import pinesRightUrl from "../assets/pines-right.webp";
import reedsRightUrl from "../assets/reeds-right.webp";

export interface StarryLakePlate {
  plate: HTMLImageElement;
  masks: HTMLImageElement;
  boat: HTMLImageElement;
  pinesLeft: HTMLImageElement;
  pinesRight: HTMLImageElement;
  reedsRight: HTMLImageElement;
}

/** Tight-cropped foreground cutout boxes in WebGL bottom-up UV space [x0, y0, x1, y1]. */
export const PINES_LEFT_UV_BOX: [number, number, number, number] = [0.0, 0.3153, 0.2461, 0.9611];
export const PINES_RIGHT_UV_BOX: [number, number, number, number] = [0.8023, 0.3889, 1.0, 0.7431];
export const REEDS_RIGHT_UV_BOX: [number, number, number, number] = [0.7547, 0.0, 1.0, 0.3347];

/** Boat placement in WebGL bottom-up UV coordinates of `lake-plate.webp`. */
export const BOAT_UV_BOX = {
  x0: 0.6398,
  x1: 0.8918,
  y0: 0.0806,
  y1: 0.2924,
} as const;

/** Key scene landmarks in WebGL bottom-up UV coordinates. */
export const LANDMARKS = {
  horizonY: 0.425,
  moonX: 0.36,
  moonY: 0.855,
  lanternX: 0.673,
  lanternY: 0.442,
  cabinX: 0.728,
  cabinY: 0.448,
} as const;

let loaded: StarryLakePlate | undefined;
let inflight: Promise<StarryLakePlate> | undefined;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`failed to load ${src}`));
    img.src = src;
  });
}

export function loadPlate(): Promise<StarryLakePlate> {
  if (loaded) return Promise.resolve(loaded);
  if (!inflight) {
    inflight = Promise.all([
      loadImage(plateUrl),
      loadImage(masksUrl),
      loadImage(boatUrl),
      loadImage(pinesLeftUrl),
      loadImage(pinesRightUrl),
      loadImage(reedsRightUrl),
    ]).then(([plate, masks, boat, pinesLeft, pinesRight, reedsRight]) => {
      loaded = { plate, masks, boat, pinesLeft, pinesRight, reedsRight };
      return loaded;
    });
  }
  return inflight;
}

export function currentPlate(): StarryLakePlate | undefined {
  return loaded;
}

/**
 * Computes cover-fit scale and center offset so the 16:9 plate fills any aspect
 * ratio (`16:9`, `16:10`, `21:9`, `32:9`, `9:16`) without stretching, keeping the
 * moon, reflective lake, cabin, and wooden boat framed cleanly.
 */
export function coverFit(
  plateAspect: number,
  canvasAspect: number,
): { scale: [number, number]; offset: [number, number] } {
  if (canvasAspect >= plateAspect) {
    const sy = plateAspect / canvasAspect;
    const offsetY = 0.5 - (1 - sy) * 0.08;
    return { scale: [1, sy], offset: [0.5, offsetY] };
  }
  const sx = canvasAspect / plateAspect;
  const offsetX = 0.5 + (1 - sx) * 0.09;
  return { scale: [sx, 1], offset: [offsetX, 0.5] };
}
