// Bundled sky/horizon backdrop plate for leek-field (ADR 0014).
// Only the sky and distant hills come from the photo; soil, chives, haze,
// pollen, and lens blur are rendered live with one matching 3D camera.
import fieldUrl from "../assets/field.webp";

export interface LeekPlate {
  field: HTMLImageElement;
}

let loaded: LeekPlate | undefined;
let inflight: Promise<LeekPlate> | undefined;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`failed to load ${src}`));
    img.src = src;
  });
}

export async function preloadLeekField(): Promise<void> {
  if (loaded) return;
  if (!inflight) {
    inflight = loadImage(fieldUrl).then((field) => {
      loaded = { field };
      return loaded;
    });
  }
  await inflight;
}

export function getLoadedPlate(): LeekPlate | undefined {
  return loaded;
}
