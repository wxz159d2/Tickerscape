import fieldUrl from "../assets/field.webp?url";
import leekAUrl from "../assets/leek-a.webp?url";
import leekBUrl from "../assets/leek-b.webp?url";
import leekCUrl from "../assets/leek-c.webp?url";

export interface LeekPlate {
  field: HTMLImageElement;
  leeks: readonly [HTMLImageElement, HTMLImageElement, HTMLImageElement];
}

let cached: LeekPlate | null = null;
let loading: Promise<LeekPlate> | null = null;

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`failed to load ${url}`));
    img.src = url;
  });
}

export function getLoadedPlate(): LeekPlate | null {
  return cached;
}

export function preloadLeekField(): Promise<void> {
  if (cached) return Promise.resolve();
  if (!loading) {
    loading = Promise.all([
      loadImage(fieldUrl),
      loadImage(leekAUrl),
      loadImage(leekBUrl),
      loadImage(leekCUrl),
    ]).then(([field, a, b, c]) => {
      cached = { field, leeks: [a, b, c] };
      return cached;
    });
  }
  return loading.then(() => undefined);
}

/**
 * Aspect-preserving cover-fit scale factors for UV coordinates so the
 * backdrop fills any monitor ratio without stretching.
 */
export function coverFit(imageAspect: number, viewAspect: number): [number, number] {
  if (viewAspect > imageAspect) {
    return [1, imageAspect / viewAspect];
  }
  return [viewAspect / imageAspect, 1];
}
