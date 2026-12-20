// Procedural 3D garlic-chive blade and airborne pollen/insect geometry
// aligned to rows converging at the sun's vanishing point.

import type { QualityTier } from "@tickerscape/theme-sdk/webgl";

/** Row spacing in metres and horizontal slope toward the low sun. */
export const ROW_SPACING = 0.44;
export const ROW_DIR = (-0.27 * (16 / 9)) / 1.9;

/** Focal length of the camera, as in the shaders. */
export const LENS = 1.9;

interface RingSpec {
  z0: number;
  z1: number;
  step: number;
  leaves: number;
  width: number;
  /** Straight pieces per blade; far ones are a few pixels tall. */
  segments: number;
}

// Three distance rings: dense narrow blades near the lens, wider sparse blades farther out.
const RINGS: readonly RingSpec[] = [
  { z0: 0.75, z1: 5.5, step: 0.15, leaves: 32, width: 1.0, segments: 6 },
  { z0: 5.5, z1: 15.0, step: 0.19, leaves: 10, width: 1.82, segments: 3 },
  { z0: 15.0, z1: 34.0, step: 0.32, leaves: 4, width: 3.3, segments: 2 },
];

export const BLADE_FLOATS = 8;

/** One distance ring: drawn on its own, nearest first, so near leaves hide far ones cheaply. */
export interface LeafRing {
  /** First blade of the ring in `data`. */
  first: number;
  segments: number;
  /** No blade of this ring is thinned out or faded. */
  solid: boolean;
  /** Blades that stay when a tall, closed field hides the rest. */
  core: number;
  /** Blades for each quality tier (prefixes of the ring). */
  counts: Record<QualityTier, number>;
}

export interface LeafFieldData {
  /** Interleaved 8-float-per-blade attribute buffer `(x, z, angle, length, lean, width, seed, seed2)`. */
  data: Float32Array;
  rings: LeafRing[];
}

/**
 * Generates deterministic 3D garlic-chive blades arranged in terraced rows.
 * Each ring is partitioned into 3 spatially uniform strata (`low`, `medium`, `high`)
 * so changing quality tier simply adjusts the instanced draw count with zero GPU re-upload.
 * Blades beyond the sides of a view of this `aspect` are left out.
 */
export function buildLeekBlades(aspect = 32 / 9): LeafFieldData {
  let rngState = 7;
  const rnd = (): number => {
    rngState = (rngState * 1664525 + 1013904223) >>> 0;
    return rngState / 4294967296;
  };

  const rings: LeafRing[] = [];
  const parts: number[][] = [];
  let first = 0;

  for (const r of RINGS) {
    const strata: [number[], number[], number[]] = [[], [], []];
    for (let z = r.z0; z < r.z1; z += r.step) {
      // Wide enough for 32:9 ultrawide and 9:16 vertical without empty edges.
      const reach = z * 1.65 + 0.7;
      const u0 = Math.ceil((-reach - ROW_DIR * z) / ROW_SPACING);
      const u1 = Math.floor((reach - ROW_DIR * z) / ROW_SPACING);
      for (let u = u0; u <= u1; u += 1) {
        const cz = z + (rnd() - 0.5) * r.step * 0.8;
        const cx = u * ROW_SPACING + ROW_DIR * cz + (rnd() - 0.5) * 0.065;
        const vigour = 0.74 + rnd() * 0.38;
        for (let i = 0; i < r.leaves; i += 1) {
          const a = rnd() * Math.PI * 2;
          const d = Math.sqrt(rnd()) * 0.036;
          // Slightly wider strap blades than generic grass to match garlic chives.
          const width = (0.0028 + rnd() * 0.0018) * r.width;
          const blade = [
            cx + Math.cos(a) * d,
            cz + Math.sin(a) * d,
            a + (rnd() - 0.5) * 1.15,
            vigour * (0.58 + rnd() * 0.46),
            0.14 + rnd() * rnd() * 0.92,
            width,
            rnd(),
            rnd(),
          ];
          // Distribute evenly across low (30%), medium (+30% = 60%), high (+40% = 100%).
          const bucket = i % 10 < 3 ? 0 : i % 10 < 6 ? 1 : 2;
          // Skipped after drawing the random numbers, so every view shows the same field.
          if (Math.abs(blade[0]!) < (blade[1]! * aspect) / LENS + 0.6)
            strata[bucket]!.push(...blade);
        }
      }
    }
    const low = strata[0].length / BLADE_FLOATS;
    const medium = low + strata[1].length / BLADE_FLOATS;
    const high = medium + strata[2].length / BLADE_FLOATS;
    rings.push({
      first,
      segments: r.segments,
      solid: r.z1 <= 7,
      core: r.leaves > 4 ? medium : low,
      counts: { low, medium, high },
    });
    parts.push(...strata);
    first += high;
  }

  const data = new Float32Array(first * BLADE_FLOATS);
  let at = 0;
  for (const part of parts) {
    data.set(part, at);
    at += part.length;
  }
  return { data, rings };
}

export const PARTICLE_FLOATS = 4;

export interface MeadowParticleData {
  /** `(x, y, z, seed)` where `seed > 0.78` denotes a darting sunlit insect, else golden pollen. */
  data: Float32Array;
  counts: Record<QualityTier, number>;
}

/** Generates airborne 3D pollen motes and tiny sunlit meadow insects. */
export function buildMeadowParticles(): MeadowParticleData {
  let rngState = 419;
  const rnd = (): number => {
    rngState = (rngState * 1664525 + 1013904223) >>> 0;
    return rngState / 4294967296;
  };
  const total = 150;
  const data = new Float32Array(total * PARTICLE_FLOATS);
  for (let i = 0; i < total; i += 1) {
    const z = 1.2 + Math.pow(rnd(), 1.25) * 13.0;
    const x = (rnd() * 2 - 1) * (z * 0.9 + 0.5);
    const y = 0.14 + rnd() * 0.82;
    data[i * 4] = x;
    data[i * 4 + 1] = y;
    data[i * 4 + 2] = z;
    data[i * 4 + 3] = rnd();
  }
  return {
    data,
    counts: { low: 45, medium: 95, high: total },
  };
}
