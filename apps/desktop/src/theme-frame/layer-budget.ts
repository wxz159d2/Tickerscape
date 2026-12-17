/**
 * Shared decode sizing for `layered-scene` PNG layers so any valid LayerPack
 * (up to 8 layers + up/down/weight attachments, 4K or 5120×1440 ultrawide)
 * decodes cleanly within a strict per-window RGBA memory budget instead of
 * failing on 4K displays.
 */

/** Matches `quality.ts`'s `MAX_WIDTH = 2560` so we never decode wider than we draw. */
export const MAX_DRAW_DIMENSION = 2560;
export const DEFAULT_DECODE_BUDGET_BYTES = 256 * 1024 * 1024;

export function computeLayerDecodeSize(
  canvasWidth: number,
  canvasHeight: number,
  fileCount: number,
  viewportWidth: number,
  viewportHeight: number,
  dpr: number,
  maxBytes: number = DEFAULT_DECODE_BUDGET_BYTES,
): [number, number] {
  const srcW = Math.max(1, Math.round(canvasWidth));
  const srcH = Math.max(1, Math.round(canvasHeight));
  const count = Math.max(1, Math.round(fileCount));
  const safeDpr = Math.max(1, Number.isFinite(dpr) ? dpr : 1);

  // Align to the window's actual needed pixels, capped at MAX_DRAW_DIMENSION (2560px).
  const capW = Math.min(MAX_DRAW_DIMENSION, Math.max(Math.ceil(viewportWidth * safeDpr), 1));
  const capH = Math.min(MAX_DRAW_DIMENSION, Math.max(Math.ceil(viewportHeight * safeDpr), 1));

  // Never upscale past the source canvas dimensions.
  const displayScale = Math.min(1, capW / srcW, capH / srcH);
  const scaledW = srcW * displayScale;
  const scaledH = srcH * displayScale;

  // Apply a single shared scale factor across all files so total RGBA bytes <= maxBytes.
  const totalBytes = scaledW * scaledH * 4 * count;
  const budgetScale = totalBytes > maxBytes ? Math.sqrt(maxBytes / totalBytes) : 1;
  const finalScale = displayScale * budgetScale;

  const outW = Math.max(1, Math.floor(srcW * finalScale));
  const outH = Math.max(1, Math.floor(srcH * finalScale));
  return [outW, outH];
}
