import fishAUrl from "../assets/fish-a.webp";
import fishBUrl from "../assets/fish-b.webp";
import fishCUrl from "../assets/fish-c.webp";
import reefUrl from "../assets/reef.webp";

/**
 * Deep reef backdrop plate (G3-C) + realistic reef fish sprites (W08g F1).
 * Provenance: ../CREDITS.md.
 * Pre-structured with an optional `layers` slot for future N5 multi-layer parallax swap.
 */
export interface AquariumPlate {
  reef: HTMLImageElement;
  fishSprites: HTMLImageElement[];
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
  pending ??= Promise.all([
    loadImage(reefUrl),
    loadImage(fishAUrl),
    loadImage(fishBUrl),
    loadImage(fishCUrl),
  ]).then(([reef, fishA, fishB, fishC]) => {
    loaded = { reef, fishSprites: [fishA, fishB, fishC] };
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
