// Loading and framing of bundled background pictures.

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("a bundled picture cannot be decoded"));
    img.src = src;
  });
}

export interface ImageSet<K extends string> {
  load(): Promise<void>;
  current(): Record<K, HTMLImageElement> | undefined;
}

/** Loads a named set of pictures once, however often `load` is called. */
export function createImageSet<K extends string>(urls: Record<K, string>): ImageSet<K> {
  let loaded: Record<K, HTMLImageElement> | undefined;
  let inflight: Promise<void> | undefined;
  return {
    load: () =>
      (inflight ??= Promise.all(
        (Object.entries(urls) as [K, string][]).map(
          async ([name, url]) => [name, await loadImage(url)] as const,
        ),
      ).then((entries) => {
        loaded = Object.fromEntries(entries) as Record<K, HTMLImageElement>;
      })),
    current: () => loaded,
  };
}

export interface Framing {
  scale: [number, number];
  offset: [number, number];
}

/**
 * Fills the canvas with the picture without stretching it. What is cut away
 * leaves `focus` (0..1 from the bottom left) as close to the middle as possible.
 * Picture position = offset + (uv - 0.5) * scale.
 */
export function frameAround(
  pictureAspect: number,
  canvasAspect: number,
  focus: readonly [number, number],
): Framing {
  const scale: [number, number] =
    canvasAspect > pictureAspect
      ? [1, pictureAspect / canvasAspect]
      : [canvasAspect / pictureAspect, 1];
  const place = (at: number, size: number) => Math.min(1 - size / 2, Math.max(size / 2, at));
  return { scale, offset: [place(focus[0], scale[0]), place(focus[1], scale[1])] };
}

/**
 * Shared by themes that place things in a 1600x900 view of their picture, with
 * y pointing down. Set `uScale` and `uOffset` from `frameAround`.
 */
export const PICTURE_GLSL = /* glsl */ `
uniform vec2 uScale, uOffset;
vec2 tsPicture(vec2 uv) {
  vec2 p = uOffset + (uv - 0.5) * uScale;
  return vec2(p.x * 1600.0, (1.0 - p.y) * 900.0);
}
vec2 tsTexel(vec2 q) {
  return vec2(q.x / 1600.0, 1.0 - q.y / 900.0);
}
vec4 tsClip(vec2 q) {
  return vec4((tsTexel(q) - uOffset) / uScale * 2.0, 0.0, 1.0);
}
`;
