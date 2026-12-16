import type { BlendMode, Layer, LayerPack } from "@tickerscape/contracts";
import { computeMoodWeights, evaluateLayerTransform, type SceneParams } from "./motion.ts";

export interface LayerAssets {
  base: CanvasImageSource;
  up?: CanvasImageSource;
  down?: CanvasImageSource;
  /** Optional grayscale weight image (white = movable, black = pinned). */
  weight?: CanvasImageSource;
}

export interface RenderableLayerPack {
  pack: LayerPack;
  assets: Record<string, LayerAssets>;
}

function toCompositeOp(blend?: BlendMode): GlobalCompositeOperation {
  switch (blend) {
    case "screen":
      return "screen";
    case "multiply":
      return "multiply";
    case "add":
      return "lighter";
    default:
      return "source-over";
  }
}

/**
 * Draws a single image with optional Live2D-style horizontal strip mesh-wave deformation.
 * When no weight map is provided, deformation grows smoothly with distance from pivot.
 */
function drawMaybeMeshWave(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  width: number,
  height: number,
  pivot: [number, number],
  waveAmpPx: number,
  wavePhase: number,
): void {
  if (waveAmpPx < 0.25) {
    ctx.drawImage(source, 0, 0, width, height);
    return;
  }

  const strips = 24;
  const srcWidth = "width" in source ? Number(source.width) : width;
  const srcHeight = "height" in source ? Number(source.height) : height;
  const stripSrcH = srcHeight / strips;
  const stripDstH = height / strips;

  for (let i = 0; i < strips; i += 1) {
    const v = (i + 0.5) / strips;
    // Distance from pivot Y determines flexibility when no weight map is present.
    const distFromPivot = Math.min(1, Math.abs(v - pivot[1]) * 1.45);
    const dx = Math.sin(wavePhase + v * Math.PI * 2.2) * waveAmpPx * distFromPivot;
    ctx.drawImage(
      source,
      0,
      i * stripSrcH,
      srcWidth,
      stripSrcH + 0.5,
      dx,
      i * stripDstH,
      width,
      stripDstH + 0.75,
    );
  }
}

function drawLayerWithVariants(
  ctx: CanvasRenderingContext2D,
  layer: Layer,
  assets: LayerAssets,
  width: number,
  height: number,
  mood: number,
  frozen: boolean,
  waveAmpPx: number,
  wavePhase: number,
): void {
  const weights = computeMoodWeights(mood, frozen);
  const baseAlpha = ctx.globalAlpha;

  const hasUp = Boolean(assets.up);
  const hasDown = Boolean(assets.down);

  if (!hasUp && !hasDown) {
    drawMaybeMeshWave(ctx, assets.base, width, height, layer.pivot, waveAmpPx, wavePhase);
    return;
  }

  if (weights.base > 0.005) {
    ctx.globalAlpha = baseAlpha * (hasUp || hasDown ? weights.base : 1);
    drawMaybeMeshWave(ctx, assets.base, width, height, layer.pivot, waveAmpPx, wavePhase);
  }
  if (assets.up && weights.up > 0.005) {
    ctx.globalAlpha = baseAlpha * weights.up;
    drawMaybeMeshWave(ctx, assets.up, width, height, layer.pivot, waveAmpPx, wavePhase);
  }
  if (assets.down && weights.down > 0.005) {
    ctx.globalAlpha = baseAlpha * weights.down;
    drawMaybeMeshWave(ctx, assets.down, width, height, layer.pivot, waveAmpPx, wavePhase);
  }
  ctx.globalAlpha = baseAlpha;
}

export interface CoverRect {
  drawW: number;
  drawH: number;
  originX: number;
  originY: number;
}

/**
 * Computes an aspect-ratio-preserving "cover" rectangle with overscan so
 * landscape layer packs never stretch vertically on portrait monitors or
 * expose edges during 5% parallax shifts.
 */
export function computeCoverRect(
  packCanvas: { width: number; height: number },
  viewport: { width: number; height: number },
  overscan = 1.08,
): CoverRect {
  const srcW = Math.max(1, packCanvas.width);
  const srcH = Math.max(1, packCanvas.height);
  const scale = Math.max(viewport.width / srcW, viewport.height / srcH) * overscan;
  const drawW = srcW * scale;
  const drawH = srcH * scale;
  return {
    drawW,
    drawH,
    originX: (viewport.width - drawW) / 2,
    originY: (viewport.height - drawH) / 2,
  };
}

/**
 * Renders one frame of a layered-scene pack onto a 2D canvas context.
 * Uses aspect-preserving cover fit + 8% overscan so parallax never exposes edges.
 */
export function renderLayeredScene(
  ctx: CanvasRenderingContext2D,
  renderable: RenderableLayerPack,
  params: SceneParams,
  timeSec: number,
  pointer: { x: number; y: number },
  frozen: boolean,
): void {
  const { width, height } = ctx.canvas;
  ctx.save();
  ctx.clearRect(0, 0, width, height);

  // Subtle global brightness modulation driven by `light` (0..1)
  const brightness = frozen ? 1 : 0.72 + params.light * 0.42;
  ctx.filter = `brightness(${brightness.toFixed(3)})`;

  // Aspect-preserving cover fit + 8% overscan (contract safe-zone: 90% central)
  const { drawW, drawH, originX, originY } = computeCoverRect(
    renderable.pack.canvas,
    { width, height },
    1.08,
  );

  for (const layer of renderable.pack.layers) {
    const assets = renderable.assets[layer.id];
    if (!assets) continue;

    const tf = evaluateLayerTransform(layer, params, timeSec, pointer, { width, height }, frozen);

    ctx.save();
    ctx.globalCompositeOperation = toCompositeOp(layer.blend);
    ctx.globalAlpha = tf.opacity;

    const pivotX = originX + layer.pivot[0] * drawW;
    const pivotY = originY + layer.pivot[1] * drawH;

    ctx.translate(pivotX + tf.translateX, pivotY + tf.translateY);
    if (tf.rotationRad !== 0) ctx.rotate(tf.rotationRad);
    if (tf.scale !== 1) ctx.scale(tf.scale, tf.scale);
    ctx.translate(-layer.pivot[0] * drawW, -layer.pivot[1] * drawH);

    if (tf.driftOffsetX !== 0) {
      const wrapped = ((tf.driftOffsetX % drawW) + drawW) % drawW;
      ctx.save();
      ctx.translate(wrapped, 0);
      drawLayerWithVariants(
        ctx,
        layer,
        assets,
        drawW,
        drawH,
        params.mood,
        frozen,
        tf.meshWaveAmplitudePx,
        tf.meshWavePhase,
      );
      ctx.translate(-drawW, 0);
      drawLayerWithVariants(
        ctx,
        layer,
        assets,
        drawW,
        drawH,
        params.mood,
        frozen,
        tf.meshWaveAmplitudePx,
        tf.meshWavePhase,
      );
      ctx.restore();
    } else {
      drawLayerWithVariants(
        ctx,
        layer,
        assets,
        drawW,
        drawH,
        params.mood,
        frozen,
        tf.meshWaveAmplitudePx,
        tf.meshWavePhase,
      );
    }

    ctx.restore();
  }

  ctx.restore();
}
