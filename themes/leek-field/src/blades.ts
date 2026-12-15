export interface BladeInstance {
  /** Normalized base x in [0, 1] */
  x: number;
  /** Normalized base y in [-0.03, 0.45] (WebGL bottom=0, top=1) */
  y: number;
  /** 0 (distant terrace) to 1 (foreground edge) */
  depth: number;
  /** Normalized base height before `growth` scaling */
  height: number;
  /** Normalized half-width at base */
  width: number;
  /** Natural lean angle in radians */
  lean: number;
  /** Deterministic random seed in [0, 1) */
  seed: number;
}

function seeded(i: number): number {
  const s = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * Upper hillside contour of the G2-B terraced meadow plate (WebGL y=0 bottom).
 * Slightly lower on the left valley, rising gently toward the right ridge.
 */
export function hillsideHorizonY(x: number): number {
  return 0.31 + 0.13 * Math.pow(Math.max(0, Math.min(1, x)), 1.35);
}

/**
 * Generates deterministic instanced leek/grass blades sorted back-to-front by
 * depth so foreground blades naturally occlude distant ones.
 */
export function generateFieldBlades(count = 2000): BladeInstance[] {
  const clamped = Math.max(120, Math.min(4000, Math.round(count)));
  const blades: BladeInstance[] = [];

  for (let i = 0; i < clamped; i += 1) {
    // Power curve concentrates density toward the foreground for natural perspective
    const rawDepth = Math.pow(seeded(i * 7 + 1), 0.72);
    const x = seeded(i * 7 + 2);
    const maxY = hillsideHorizonY(x);
    // y=maxY at depth=0 (distant terrace), y=-0.025 at depth=1 (foreground bottom)
    const y = maxY * (1 - rawDepth) - 0.025 * rawDepth + (seeded(i * 7 + 3) - 0.5) * 0.018;

    // Perspective scaling: taller & wider blades in foreground, delicate tufts further back
    const persp = 0.24 + rawDepth * 0.92;
    const heightVar = 0.68 + seeded(i * 7 + 4) * 0.64;
    const height = 0.135 * persp * heightVar;
    const width = (0.0024 + seeded(i * 7 + 5) * 0.0022) * persp;
    const lean = (seeded(i * 7 + 6) - 0.5) * 0.36;
    const seed = seeded(i * 7 + 7);

    blades.push({ x, y, depth: rawDepth, height, width, lean, seed });
  }

  // Sort far-to-near for clean alpha blending
  blades.sort((a, b) => a.depth - b.depth);
  return blades;
}

/**
 * Computes how many blades are active for the current `growth` parameter (0..1),
 * ensuring a smooth density transition without popping.
 */
export function activeBladeCount(total: number, growth: number): number {
  const g = Math.max(0, Math.min(1, growth));
  return Math.max(1, Math.round(total * (0.45 + g * 0.55)));
}
