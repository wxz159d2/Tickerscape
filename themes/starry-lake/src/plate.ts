// Bundled artwork for starry-lake (ADR 0014): 2560x1440 plate, packed masks, and boat sprite.
import boatUrl from "../assets/boat.webp";
import masksUrl from "../assets/masks.webp";
import plateUrl from "../assets/lake-plate.webp";
import shoreUrl from "../assets/shore.webp";

export interface StarryLakePlate {
  plate: HTMLImageElement;
  masks: HTMLImageElement;
  boat: HTMLImageElement;
  /** R distance from the waterline, G where the tide laps, B reeds in front of the boat. */
  shore: HTMLImageElement;
}

/** Boat placement in WebGL bottom-up UV coordinates of `lake-plate.webp`. */
export const BOAT_UV_BOX = {
  x0: 0.6375,
  x1: 0.8984,
  y0: 0.0694,
  y1: 0.3111,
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
      loadImage(shoreUrl),
    ]).then(([plate, masks, boat, shore]) => {
      loaded = { plate, masks, boat, shore };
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
    // Ultrawide (21:9, 32:9): crop top/bottom slightly; stays exact [0.5, 0.5] at 16:9
    const sy = plateAspect / canvasAspect;
    const offsetY = 0.5 - (1 - sy) * 0.08;
    return { scale: [1, sy], offset: [0.5, offsetY] };
  }
  // Narrow or vertical (16:10, 9:16): crop left/right, center around moon + lake + boat
  const sx = canvasAspect / plateAspect;
  const offsetX = 0.5 + (1 - sx) * 0.09;
  return { scale: [sx, 1], offset: [offsetX, 0.5] };
}
