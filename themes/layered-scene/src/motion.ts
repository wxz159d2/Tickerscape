import type { Layer, LayerParam, Motion } from "@tickerscape/contracts";

export interface SceneParams {
  mood: number;
  energy: number;
  wind: number;
  light: number;
  weather: number;
  calm: number;
}

export const DEFAULT_SCENE_PARAMS: SceneParams = {
  mood: 0.5,
  energy: 0.45,
  wind: 0.35,
  light: 0.65,
  weather: 0.2,
  calm: 0.1,
};

export interface MoodWeights {
  base: number;
  up: number;
  down: number;
}

/**
 * Computes crossfade weights for base, `.up`, and `.down` variants from `mood` (0..1).
 * When frozen (Boss Key), always locks to the neutral base image (mood = 0.5).
 */
export function computeMoodWeights(mood: number, frozen: boolean): MoodWeights {
  if (frozen) {
    return { base: 1, up: 0, down: 0 };
  }
  const m = Math.max(0, Math.min(1, mood));
  if (m >= 0.5) {
    const up = (m - 0.5) * 2;
    return { base: 1 - up, up, down: 0 };
  }
  const down = (0.5 - m) * 2;
  return { base: 1 - down, up: 0, down };
}

export interface LayerTransform {
  translateX: number;
  translateY: number;
  driftOffsetX: number;
  rotationRad: number;
  scale: number;
  opacity: number;
  meshWaveAmplitudePx: number;
  meshWavePhase: number;
}

function getDriveFactor(motion: Motion, params: SceneParams): number {
  const driveKey: LayerParam | undefined = motion.drive;
  const driveVal = driveKey ? params[driveKey] : 0.5;
  // Energy scales amplitude from 0.25x (near still) to 2.0x (high energy),
  // while calm pulls everything smoothly toward 0.
  const energyGain = 0.25 + params.energy * 1.75;
  const calmDamping = Math.max(0, 1 - params.calm * 0.95);
  const driveGain = 0.4 + driveVal * 1.2;
  return energyGain * calmDamping * driveGain;
}

/**
 * Evaluates parallax and all 6 layer-pack motion types for a layer at time `timeSec`.
 * Returns neutral identity transform when `frozen` is true.
 */
export function evaluateLayerTransform(
  layer: Layer,
  params: SceneParams,
  timeSec: number,
  pointer: { x: number; y: number },
  viewport: { width: number; height: number },
  frozen: boolean,
): LayerTransform {
  const baseOpacity = layer.role === "fx" ? Math.min(1, 0.25 + params.weather * 0.75) : 1;

  if (frozen) {
    return {
      translateX: 0,
      translateY: 0,
      driftOffsetX: 0,
      rotationRad: 0,
      scale: 1,
      opacity: layer.role === "fx" ? 0.35 : 1,
      meshWaveAmplitudePx: 0,
      meshWavePhase: 0,
    };
  }

  const calmDamping = Math.max(0, 1 - params.calm * 0.95);
  // Safe zone is 5% on each side -> cap parallax to <= 3.5% of viewport.
  const maxParallaxX = viewport.width * 0.032 * layer.depth;
  const maxParallaxY = viewport.height * 0.024 * layer.depth;
  const ambientDriftX = Math.sin(timeSec * 0.35) * 0.25 * calmDamping;
  const ambientDriftY = Math.cos(timeSec * 0.27) * 0.2 * calmDamping;

  const translateX = (pointer.x + ambientDriftX) * maxParallaxX;
  let translateY = (pointer.y + ambientDriftY) * maxParallaxY;
  let driftOffsetX = 0;
  let rotationRad = 0;
  let scale = 1;
  let opacity = baseOpacity;
  let meshWaveAmplitudePx = 0;
  let meshWavePhase = 0;

  for (const motion of layer.motions) {
    const period = Math.max(0.25, motion.period_s);
    const omega = (Math.PI * 2) / period;
    const gain = getDriveFactor(motion, params);
    const amp = motion.amplitude * gain;

    switch (motion.type) {
      case "sway": {
        const windSpeed = 0.75 + params.wind * 1.25;
        rotationRad += Math.sin(timeSec * omega * windSpeed) * amp * 0.14;
        break;
      }
      case "breathe": {
        scale += Math.sin(timeSec * omega) * amp * 0.045;
        break;
      }
      case "float": {
        translateY += Math.sin(timeSec * omega) * amp * viewport.height * 0.025;
        break;
      }
      case "drift": {
        const windSpeed = 0.5 + params.wind * 1.8;
        const speedPxPerSec = (viewport.width / period) * windSpeed * Math.max(0.2, amp);
        driftOffsetX = (driftOffsetX + timeSec * speedPxPerSec) % Math.max(1, viewport.width);
        break;
      }
      case "flicker": {
        const wave = 0.5 + 0.5 * Math.sin(timeSec * omega + 1.3 * Math.sin(timeSec * omega * 0.37));
        const flickerFactor = 1 - amp * 0.45 * (1 - wave);
        opacity *= Math.max(0.15, Math.min(1.2, flickerFactor));
        break;
      }
      case "mesh-wave": {
        const windSpeed = 0.7 + params.wind * 1.4;
        meshWaveAmplitudePx += amp * viewport.width * 0.018;
        meshWavePhase = timeSec * omega * windSpeed;
        break;
      }
    }
  }

  return {
    translateX,
    translateY,
    driftOffsetX,
    rotationRad,
    scale,
    opacity: Math.max(0, Math.min(1, opacity)),
    meshWaveAmplitudePx,
    meshWavePhase,
  };
}
