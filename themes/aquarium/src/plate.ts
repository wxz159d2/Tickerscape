// Bundled reef plate, refined depth/sway/shadow-lift map, and 3 fish species (ADR 0014).
import fishAUrl from "../assets/fish-a.webp";
import fishBUrl from "../assets/fish-b.webp";
import fishCUrl from "../assets/fish-c.webp";
import depthUrl from "../assets/reef-depth.webp";
import reefUrl from "../assets/reef.webp";

export interface AquariumPlate {
  reef: HTMLImageElement;
  depth: HTMLImageElement;
  fishA: HTMLImageElement;
  fishB: HTMLImageElement;
  fishC: HTMLImageElement;
}

let loaded: AquariumPlate | undefined;
let inflight: Promise<AquariumPlate> | undefined;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`failed to load ${src}`));
    img.src = src;
  });
}

export async function loadPlate(): Promise<void> {
  if (loaded) return;
  if (!inflight) {
    inflight = Promise.all([
      loadImage(reefUrl),
      loadImage(depthUrl),
      loadImage(fishAUrl),
      loadImage(fishBUrl),
      loadImage(fishCUrl),
    ]).then(([reef, depth, fishA, fishB, fishC]) => {
      loaded = { reef, depth, fishA, fishB, fishC };
      return loaded;
    });
  }
  await inflight;
}

export function currentPlate(): AquariumPlate | undefined {
  return loaded;
}
