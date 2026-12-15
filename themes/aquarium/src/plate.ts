import reefUrl from "../assets/reef.webp";

/**
 * Deep reef backdrop plate (G3-C). Provenance: ../CREDITS.md.
 * Pre-structured with an optional `layers` slot for future N5 multi-layer parallax swap.
 */
export interface AquariumPlate {
  reef: HTMLImageElement;
  layers?: {
    background?: HTMLImageElement;
    far?: HTMLImageElement;
    mid?: HTMLImageElement;
    near?: HTMLImageElement;
  };
}

export function coverFit(pictureAspect: number, canvasAspect: number): [number, number] {
  return pictureAspect > canvasAspect
    ? [canvasAspect / pictureAspect, 1]
    : [1, pictureAspect / canvasAspect];
}

async function loadImage(url: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
}

let pending: Promise<AquariumPlate> | undefined;
let loaded: AquariumPlate | undefined;

export function loadPlate(): Promise<AquariumPlate> {
  pending ??= loadImage(reefUrl).then((reef) => {
    loaded = { reef };
    return loaded;
  });
  return pending;
}

export function currentPlate(): AquariumPlate | undefined {
  if (!pending) {
    loadPlate().catch((error: unknown) => console.error("aquarium reef plate failed", error));
  }
  return loaded;
}
