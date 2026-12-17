// 3D physical-scale reef fish school simulation with reef obstacle avoidance,
// buoyancy depth control, feeding_frenzy surface gathering, and vent bubbles.

import type { QualityTier } from "@tickerscape/theme-sdk/webgl";

export interface FishGroupSpec {
  n: number;
  kind: 0 | 1 | 2;
  /** Real body length in metres. */
  size: number;
  speed: number;
  home: readonly [number, number, number];
  box: readonly [number, number, number];
  roam: boolean;
}

export interface Fish3D {
  g: FishGroupSpec;
  p: [number, number, number];
  v: [number, number, number];
  d: [number, number, number];
  off: [number, number, number];
  len: number;
  phase: number;
  seed: number;
  tint: number;
  /** Tier bucket 0 (low), 1 (medium), 2 (high) so quality scaling never pops. */
  bucket: 0 | 1 | 2;
}

interface ReefObstacle {
  cx: number;
  cy: number;
  cz: number;
  r: number;
}

// 3D reef rock/coral volumes matching `reef.webp` so fish steer around stone and never clip.
const REEF_OBSTACLES: readonly ReefObstacle[] = [
  { cx: -1.85, cy: -0.95, cz: 4.5, r: 0.92 }, // left mid coral ridge
  { cx: 1.85, cy: -0.88, cz: 4.1, r: 0.96 }, // right mid coral ridge
  { cx: -0.95, cy: -1.25, cz: 2.35, r: 0.85 }, // foreground left boulder
  { cx: 1.05, cy: -1.2, cz: 2.25, r: 0.82 }, // foreground right boulder
  { cx: 0.05, cy: -1.35, cz: 6.2, r: 0.72 }, // far central reef mound
];

// Three fixed rock crevices where bubble streams emerge.
const BUBBLE_VENTS: readonly [number, number, number][] = [
  [-1.1, -0.78, 4.2],
  [1.35, -0.82, 3.6],
  [0.35, -1.08, 6.4],
];

const GROUPS: readonly FishGroupSpec[] = [
  {
    n: 70,
    kind: 0,
    size: 0.27,
    speed: 0.85,
    home: [0, 0.72, 6.8],
    box: [2.3, 0.42, 1.6],
    roam: true,
  },
  {
    n: 85,
    kind: 1,
    size: 0.1,
    speed: 0.24,
    home: [1.75, 0.26, 4.7],
    box: [0.95, 0.4, 0.9],
    roam: false,
  },
  {
    n: 60,
    kind: 2,
    size: 0.115,
    speed: 0.27,
    home: [-1.75, 0.06, 4.9],
    box: [1.0, 0.38, 0.9],
    roam: false,
  },
];

const SPECKS = 420;
const BUBBLES = 90;
const FLAKES = 60;
export const TOTAL_DUST = SPECKS + BUBBLES + FLAKES;

function wrap01(v: number): number {
  return v - Math.floor(v);
}

/** Seabed floor height in metres at world `(x, z)` so fish stay above the sand and rocks. */
export function seabedHeight(x: number, z: number): number {
  const edgeRise = Math.min(0.45, (x * x) * 0.045);
  const slope = -1.18 + Math.min(0.45, Math.max(0, (z - 3.5) * 0.04));
  return slope + edgeRise;
}

export class ReefSimulation {
  readonly fish: Fish3D[];
  readonly fishCounts: Record<QualityTier, number>;
  readonly dustCounts: Record<QualityTier, number>;
  private readonly specks: [number, number, number, number][];
  private clock = 0;

  constructor(seed = 11) {
    let state = seed >>> 0;
    const rnd = (): number => {
      state = (state * 1664525 + 1013904223) >>> 0;
      return state / 4294967296;
    };
    const spread = (r: number): number => (rnd() + rnd() - 1) * r;

    const buckets: [Fish3D[], Fish3D[], Fish3D[]] = [[], [], []];
    for (const g of GROUPS) {
      for (let i = 0; i < g.n; i += 1) {
        const bucket: 0 | 1 | 2 = i % 10 < 4 ? 0 : i % 10 < 7 ? 1 : 2;
        const p: [number, number, number] = [
          g.home[0] + spread(g.box[0]),
          g.home[1] + spread(g.box[1]),
          Math.max(2.3, g.home[2] + spread(g.box[2])),
        ];
        buckets[bucket].push({
          g,
          p,
          v: [g.speed * (g.roam ? 1 : rnd() - 0.5), 0, spread(0.3) * g.speed],
          d: [1, 0, 0],
          off: [spread(g.box[0]), spread(g.box[1]), spread(g.box[2])],
          len: g.size * (0.78 + rnd() * 0.4),
          phase: rnd() * Math.PI * 2,
          seed: rnd() * 100,
          tint: 0.86 + rnd() * 0.24,
          bucket,
        });
      }
    }

    this.fish = [...buckets[0], ...buckets[1], ...buckets[2]];
    this.fishCounts = {
      low: buckets[0].length,
      medium: buckets[0].length + buckets[1].length,
      high: this.fish.length,
    };

    this.specks = Array.from({ length: TOTAL_DUST }, () => [rnd(), rnd(), rnd(), rnd()]);
    this.dustCounts = {
      low: Math.round(TOTAL_DUST * 0.4),
      medium: Math.round(TOTAL_DUST * 0.7),
      high: TOTAL_DUST,
    };

    // Pre-warm 6 seconds so fish start in natural schools rather than initial spawn boxes.
    for (let i = 0; i < 180; i += 1) {
      this.step(1 / 30, 0.45, 0.5, 0);
    }
  }

  private groupCentre(g: FishGroupSpec, t: number, buoyancy: number, feed: number): [number, number, number] {
    const depthShift = (buoyancy - 0.5) * 0.55;
    if (feed > 0.05) {
      // During feeding_frenzy, all schools rise toward the falling flakes near the upper water column.
      const feedTarget: [number, number, number] = [
        Math.sin(t * 0.7 + g.kind * 2.1) * 0.9,
        1.05 + (g.kind === 0 ? 0.18 : 0.05),
        4.2 + g.kind * 0.5,
      ];
      const base = this.homeCentre(g, t, depthShift);
      const blend = Math.min(1, feed * 1.15);
      return [
        base[0] + (feedTarget[0] - base[0]) * blend,
        base[1] + (feedTarget[1] - base[1]) * blend,
        base[2] + (feedTarget[2] - base[2]) * blend,
      ];
    }
    return this.homeCentre(g, t, depthShift);
  }

  private homeCentre(g: FishGroupSpec, t: number, depthShift: number): [number, number, number] {
    if (!g.roam) {
      return [g.home[0], g.home[1] + depthShift * 0.7, g.home[2]];
    }
    const a = t * 0.085 + 1.2;
    return [
      Math.sin(a) * 2.7,
      0.62 + depthShift + Math.sin(a * 1.7) * 0.22,
      6.1 + Math.cos(a) * 2.4,
    ];
  }

  /** Advances fish boids in 3D metres. When `dt === 0`, state stays completely frozen. */
  step(dt: number, activity: number, buoyancy: number, feed: number): void {
    if (dt <= 0) return;
    const stepDt = Math.min(0.05, dt);
    this.clock += stepDt;
    const t = this.clock;
    const hurry = 0.62 + activity * 1.1 + feed * 0.75;

    for (const f of this.fish) {
      const { g } = f;
      const c = this.groupCentre(g, t, buoyancy, feed);
      let ax = 0;
      let ay = 0;
      let az = 0;

      // Smooth attraction to group home + individual wander
      const pull = g.roam ? 0.92 : 1.3;
      const w0 = Math.sin(t * (0.35 + (f.seed % 1) * 0.5) + f.seed) * g.box[0] * 0.45;
      const w1 = Math.sin(t * (0.35 + (f.seed % 1) * 0.5) + f.seed * 2) * g.box[1] * 0.45;
      const w2 = Math.sin(t * (0.35 + (f.seed % 1) * 0.5) + f.seed * 3) * g.box[2] * 0.45;
      ax += (c[0] + f.off[0] + w0 - f.p[0]) * pull;
      ay += (c[1] + f.off[1] + w1 - f.p[1]) * pull;
      az += (c[2] + f.off[2] + w2 - f.p[2]) * pull;

      // Local boids alignment & separation within same species
      let n = 0;
      let mvx = 0;
      let mvy = 0;
      let mvz = 0;
      const r = g.size * 3.2;
      const r2 = r * r;
      const gap = g.size * 1.28;
      const gap2 = gap * gap;

      for (const o of this.fish) {
        if (o === f || o.g !== g) continue;
        const dx = f.p[0] - o.p[0];
        const dy = f.p[1] - o.p[1];
        const dz = f.p[2] - o.p[2];
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > r2 || d2 < 1e-8) continue;
        n += 1;
        mvx += o.v[0];
        mvy += o.v[1];
        mvz += o.v[2];
        if (d2 < gap2) {
          const k = (gap / Math.sqrt(d2) - 1) * 2.2;
          ax += dx * k;
          ay += dy * k;
          az += dz * k;
        }
      }

      if (n > 0) {
        const align = g.roam ? 2.4 : 0.7;
        ax += (mvx / n - f.v[0]) * align;
        ay += (mvy / n - f.v[1]) * align;
        az += (mvz / n - f.v[2]) * align;
      }

      // 3D reef obstacle & seabed avoidance so fish never clip through rocks
      const floorY = seabedHeight(f.p[0], f.p[2]) + f.len * 0.9 + 0.14;
      if (f.p[1] < floorY) {
        ay += (floorY - f.p[1]) * 6.5;
      }
      for (const obs of REEF_OBSTACLES) {
        const dx = f.p[0] - obs.cx;
        const dy = f.p[1] - obs.cy;
        const dz = f.p[2] - obs.cz;
        const dist = Math.hypot(dx, dy, dz);
        const minD = obs.r + f.len * 0.75;
        if (dist < minD && dist > 1e-4) {
          const push = ((minD - dist) / minD) * 7.5;
          ax += (dx / dist) * push;
          ay += (Math.max(0.25, dy / dist)) * push;
          az += (dz / dist) * push;
        }
      }

      f.v[0] += ax * stepDt;
      f.v[1] = (f.v[1] + ay * stepDt) * (1 - 1.35 * stepDt);
      f.v[2] += az * stepDt;

      const s = Math.hypot(f.v[0], f.v[1], f.v[2]);
      const maxS = g.speed * hurry * 1.5;
      const minS = g.speed * hurry * 0.45;
      const scale = s > maxS ? maxS / s : s < minS ? minS / Math.max(s, 1e-4) : 1;
      f.v[0] *= scale;
      f.v[1] *= scale;
      f.v[2] *= scale;

      f.p[0] += f.v[0] * stepDt;
      f.p[1] = Math.min(1.55, Math.max(floorY - 0.05, f.p[1] + f.v[1] * stepDt));
      f.p[2] = Math.max(2.15, Math.min(14.5, f.p[2] + f.v[2] * stepDt));

      // Smooth 3D body heading turn — never flips abruptly
      const turn = 1 - Math.exp(-stepDt * 3.5);
      const speedNow = Math.hypot(f.v[0], f.v[1], f.v[2]) || 1;
      f.d[0] += (f.v[0] / speedNow - f.d[0]) * turn;
      f.d[1] += ((f.v[1] / speedNow) * 0.45 - f.d[1]) * turn;
      f.d[2] += (f.v[2] / speedNow - f.d[2]) * turn;
      f.phase += stepDt * (3.5 + (speedNow / f.len) * 2.6);
    }
  }

  /** Packs fish instances into a flat 12-float-per-fish vertex buffer. */
  packFish(out: Float32Array, ratios: readonly [number, number, number]): void {
    for (let i = 0; i < this.fish.length; i += 1) {
      const f = this.fish[i]!;
      const base = i * 12;
      out[base] = f.p[0];
      out[base + 1] = f.p[1];
      out[base + 2] = f.p[2];
      out[base + 3] = f.len;
      out[base + 4] = f.d[0];
      out[base + 5] = f.d[1];
      out[base + 6] = f.d[2];
      out[base + 7] = f.phase;
      out[base + 8] = f.g.kind;
      out[base + 9] = ratios[f.g.kind];
      out[base + 10] = 1.0;
      out[base + 11] = f.tint;
    }
  }

  /** Packs marine snow specks, rising crevice bubbles, and feeding flakes into `out`. */
  packDust(out: Float32Array, bubbles: number): void {
    const t = this.clock;
    for (let i = 0; i < this.specks.length; i += 1) {
      const [a, b, c, d] = this.specks[i]!;
      let x: number;
      let y: number;
      let z: number;
      let r: number;
      let kind = 0;
      if (i < SPECKS) {
        z = 0.9 + c * c * 9;
        x = (wrap01(a + t * 0.006 + 0.01 * Math.sin(t * 0.3 + d * 9)) * 2 - 1) * z;
        y = (wrap01(b - t * 0.004 + 0.006 * Math.sin(t * 0.5 + a * 9)) * 1.3 - 0.75) * z * 0.6;
        r = 0.0008 + d * 0.0016;
      } else if (i < SPECKS + BUBBLES) {
        const v = BUBBLE_VENTS[i % BUBBLE_VENTS.length]!;
        const life = wrap01(t * 0.12 + a * 0.22 + (i % 3) * 0.31);
        const h = life * 4.2;
        x = v[0] + Math.sin(h * 5 + b * 6) * 0.03 * (1 + h) + (c - 0.5) * 0.12 * h;
        y = v[1] + h * (0.85 + d * 0.3);
        z = v[2];
        // Keep subtle bubbles alive even when bubbles param is low.
        const density = 0.18 + bubbles * 0.82;
        r = (0.0032 + d * d * 0.01) * (1 + h * 0.12) * (b < density ? 1 : 0);
        kind = 1;
      } else {
        x = (a * 2 - 1) * 1.8;
        y = 1.5 - wrap01(b + t * 0.065) * 1.45;
        z = 3.5 + c * 2.5;
        r = 0.0055;
        kind = 2;
      }
      const base = i * 6;
      out[base] = x;
      out[base + 1] = y;
      out[base + 2] = z;
      out[base + 3] = r;
      out[base + 4] = kind;
      out[base + 5] = d;
    }
  }
}
