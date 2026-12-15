import cityUrl from "../assets/city.webp";
import skyUrl from "../assets/sky-mask.webp";

/** The still street and where its sky is. Provenance: ../CREDITS.md. */
export interface Plate {
  city: HTMLImageElement;
  /** White where the sky is, so the engine can recolour it. */
  skyMask: HTMLImageElement;
}

/** Where the street disappears in the picture, 0..1 from the bottom left. */
export const VANISHING_POINT = [0.61, 0.325] as const;

/** Part of a 0..1 canvas axis pair that the picture covers when it fills the canvas. */
export function coverFit(pictureAspect: number, canvasAspect: number): [number, number] {
  return pictureAspect > canvasAspect
    ? [canvasAspect / pictureAspect, 1]
    : [1, pictureAspect / canvasAspect];
}

/** Maps a point of the picture to the canvas. */
export function toCanvas(
  point: readonly [number, number],
  fit: readonly [number, number],
): [number, number] {
  return [(point[0] - 0.5) / fit[0] + 0.5, (point[1] - 0.5) / fit[1] + 0.5];
}

async function loadImage(url: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
}

let pending: Promise<Plate> | undefined;
let loaded: Plate | undefined;

/** Loads the pictures once. */
export function loadPlate(): Promise<Plate> {
  pending ??= Promise.all([loadImage(cityUrl), loadImage(skyUrl)]).then(([city, skyMask]) => {
    loaded = { city, skyMask };
    return loaded;
  });
  return pending;
}

/** The pictures if they are ready; otherwise starts loading them. */
export function currentPlate(): Plate | undefined {
  if (!pending) {
    loadPlate().catch((error: unknown) => console.error("city-night pictures failed", error));
  }
  return loaded;
}
