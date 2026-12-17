// Jellyfish in metres: x to the right, y up, z away from the eye.
import { createRng } from "@tickerscape/theme-sdk/webgl";

export const MAX_JELLIES = 12;
/** Wide frilled arms, then thin threads around the rim. */
export const ARMS = 4;
export const THREADS = 14;
export const CHAINS = ARMS + THREADS;
export const NODES = 13;
export const FOCAL = 1300;
export const CENTRE_Y = 350;
const NEAREST = 5.4;
const SPACING = 0.92;

type Vec3 = [number, number, number];

export interface Jelly {
  p: Vec3;
  v: Vec3;
  /** Unit vector from the bell opening to its top. */
  up: Vec3;
  side: Vec3;
  front: Vec3;
  radius: number;
  seed: number;
  /** 0 open .. 1 squeezed. */
  squeeze: number;
  phase: number;
  rate: number;
  /** Picks the pigment in the shader. */
  hue: number;
  presence: number;
  glow: number;
  /** CHAINS x NODES x 3 positions, then the same for the previous step. */
  nodes: Float32Array;
  before: Float32Array;
}

/** A stroke is a quick squeeze and a slow opening, as in real jellyfish. */
export function squeezeAt(phase: number): number {
  const t = phase - Math.floor(phase);
  if (t < 0.28) return Math.sin((t / 0.28) * Math.PI * 0.5) ** 2;
  return Math.cos(((t - 0.28) / 0.72) * Math.PI * 0.5) ** 2;
}

export function toPicture(x: number, y: number, z: number) {
  const scale = FOCAL / z;
  return { x: 800 + x * scale, y: CENTRE_Y - y * scale, scale };
}

const norm = (x: number, y: number, z: number): Vec3 => {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
};

export class Jellies {
  /** Far to near, so drawing in order blends correctly. */
  readonly all: Jelly[];
  private time = 0;

  constructor() {
    const rng = createRng(123);
    this.all = Array.from({ length: MAX_JELLIES }, (_, i) => {
      const z = this.home(i);
      // Golden steps spread them over the width of the picture.
      const x = (((i * 0.618 + 0.22) % 1) - 0.5) * 1.02 * (1600 / FOCAL) * z;
      return {
        p: [x, (0.02 + rng() * 0.16) * z, z],
        v: [0, 0, 0],
        up: norm(rng() - 0.5, 1.6, rng() * 0.5 - 0.35),
        side: [1, 0, 0],
        front: [0, 0, 1],
        radius: 0.2 + rng() * 0.15,
        seed: rng() * 100,
        squeeze: 0,
        phase: rng(),
        rate: 0.3 + rng() * 0.14,
        hue: i % 3 === 1 ? 1 : i % 4 === 2 ? 0.5 : 0,
        presence: 0,
        glow: 0,
        nodes: new Float32Array(CHAINS * NODES * 3),
        before: new Float32Array(CHAINS * NODES * 3),
      };
    });
    for (const j of this.all) this.hang(j);
    for (let i = 0; i < 400; i += 1) this.step(1 / 30, 0.5, 0.3, -1, 0.5);
  }

  private home(i: number): number {
    return NEAREST + (MAX_JELLIES - 1 - i) * SPACING;
  }

  /** Where chain `c` is tied to the bell. */
  private root(j: Jelly, c: number): Vec3 {
    const arm = c < ARMS;
    const angle = arm ? (c / ARMS) * 6.283 + 0.6 : ((c - ARMS) / THREADS) * 6.283;
    // The thread roots follow the rim that the bell shader draws.
    const r = j.radius * (arm ? 0.16 : 0.97 * (1 - 0.34 * j.squeeze));
    const drop = j.radius * (arm ? -0.2 : 0.07 + 0.27 * j.squeeze);
    const a = Math.cos(angle) * r;
    const b = Math.sin(angle) * r;
    const { p, side, front, up } = j;
    return [
      p[0] + side[0] * a + front[0] * b - up[0] * drop,
      p[1] + side[1] * a + front[1] * b - up[1] * drop,
      p[2] + side[2] * a + front[2] * b - up[2] * drop,
    ];
  }

  private link(j: Jelly, c: number): number {
    const own = 0.75 + 0.25 * (Math.sin(c * 12.9 + j.seed) + 1);
    return (j.radius * (c < ARMS ? 2.6 : 4.2) * own) / (NODES - 1);
  }

  private hang(j: Jelly): void {
    this.frame(j);
    for (let c = 0; c < CHAINS; c += 1) {
      const r = this.root(j, c);
      const link = this.link(j, c);
      for (let n = 0; n < NODES; n += 1) {
        for (let k = 0; k < 3; k += 1) {
          const at = (c * NODES + n) * 3 + k;
          j.nodes[at] = j.before[at] = r[k]! - j.up[k]! * n * link;
        }
      }
    }
  }

  private frame(j: Jelly): void {
    const { up } = j;
    const side = norm(up[1], -up[0], 0);
    j.side = side;
    j.front = [
      up[1] * side[2] - up[2] * side[1],
      up[2] * side[0] - up[0] * side[2],
      up[0] * side[1] - up[1] * side[0],
    ];
  }

  step(dt: number, amount: number, swell: number, event: number, dark: number): void {
    if (dt <= 0) return;
    this.time += dt;
    const t = this.time;
    const count = 3 + amount * (MAX_JELLIES - 3);
    // The whole water body moves back and forth.
    const surge = Math.sin(t * 0.42) * (0.05 + swell * 0.28);
    this.all.forEach((j, i) => {
      // Appear in mixed order of distance, so any count looks even.
      const order = (i * 5 + 3) % MAX_JELLIES;
      j.presence += ((order < count ? 1 : 0) - j.presence) * Math.min(1, dt * 0.35);
      j.phase += dt * j.rate * (0.75 + swell * 0.7);
      const was = j.squeeze;
      j.squeeze = squeezeAt(j.phase);
      const push = Math.max(0, j.squeeze - was) * j.radius * 0.95;

      const { p, v, up } = j;
      const lean = -p[0] / ((800 / FOCAL) * p[2]);
      // Each one has its own height, between the top of the picture and the coral.
      const level = (0.02 + 0.13 * ((j.seed * 0.37) % 1) + 0.03 * Math.sin(t * 0.045 + j.seed)) * p[2];
      const high = (p[1] - level) / (p[2] * 0.12);
      // Near the edge of the picture it turns back; high up it tips over and sinks.
      const goal = norm(
        Math.sin(t * 0.07 + j.seed) * 0.5 + Math.max(0, Math.abs(lean) - 0.7) * Math.sign(lean) * 3,
        1.25 - Math.max(0, high) * 1.1,
        Math.sin(t * 0.05 + j.seed * 2) * 0.35 - 0.12,
      );
      const turn = Math.min(1, dt * 0.35);
      j.up = norm(
        up[0] + (goal[0] - up[0]) * turn,
        up[1] + (goal[1] - up[1]) * turn,
        up[2] + (goal[2] - up[2]) * turn,
      );
      this.frame(j);
      const drag = Math.exp(-dt * 0.75);
      for (let k = 0; k < 3; k += 1) v[k] = (v[k]! + j.up[k]! * push) * drag;
      // Keep clear of the others as seen in the picture.
      let apart = 0;
      for (const o of this.all) {
        if (o === j || o.presence < 0.1) continue;
        const dx = p[0] / p[2] - o.p[0] / o.p[2];
        const dy = p[1] / p[2] - o.p[1] / o.p[2];
        const d2 = dx * dx + dy * dy;
        if (d2 < 0.02) apart += (dx < 0 ? -1 : 1) * (1 - d2 / 0.02);
      }
      p[0] += (v[0] + surge + apart * 0.07) * dt;
      p[1] += (v[1] - 0.09 - high * 0.07 - Math.max(0, high - 0.5) * 0.3 + Math.sin(t * 0.3 + p[0]) * 0.015) * dt;
      p[2] += (v[2] - (p[2] - this.home(i)) * 0.05) * dt;

      const wave = event < 0 ? -1 : event - 0.3 - (p[2] - NEAREST) * 0.42;
      const flash =
        wave < 0 ? 0 : Math.min(1, wave / 0.5) * Math.exp(-Math.max(0, wave - 0.5) * 0.55);
      const idle = (0.13 + 0.16 * dark) * (0.75 + 0.25 * Math.sin(t * 0.8 + j.seed));
      j.glow += (idle + flash - j.glow) * Math.min(1, dt * 6);
      this.trail(j, dt, surge, swell);
    });
  }

  private trail(j: Jelly, dt: number, surge: number, swell: number): void {
    const { nodes, before } = j;
    const t = this.time;
    const keep = Math.exp(-dt * 2.6);
    // Slow curls of the water, shared by neighbouring threads.
    const water = 0.12 + swell * 0.25;
    const force = (1 - keep) * dt * 1.4;
    for (let c = 0; c < CHAINS; c += 1) {
      const root = this.root(j, c);
      const link = this.link(j, c);
      const curl = c < ARMS ? water * 0.35 : water;
      const base = c * NODES * 3;
      for (let k = 0; k < 3; k += 1) nodes[base + k] = before[base + k] = root[k]!;
      for (let n = 1; n < NODES; n += 1) {
        const at = base + n * 3;
        const y = nodes[at + 1]!;
        const push = [
          (surge + Math.sin(y * 3.4 + t * 0.8 + c * 0.6 + j.seed) * curl) * 1.1,
          -0.17,
          Math.cos(y * 2.9 + t * 0.6 + c * 0.9) * curl,
        ];
        for (let k = 0; k < 3; k += 1) {
          const now = nodes[at + k]!;
          nodes[at + k] = now + (now - before[at + k]!) * keep + push[k]! * force;
          before[at + k] = now;
        }
      }
      // Threads resist sharp bends and leave the bell along its axis.
      for (let k = 0; k < 3; k += 1) {
        const first = base + 3 + k;
        nodes[first] = nodes[first]! + (root[k]! - j.up[k]! * link - nodes[first]!) * 0.3;
      }
      for (let at = base + 3; at < base + (NODES - 1) * 3; at += 1) {
        nodes[at] = nodes[at]! + ((nodes[at - 3]! + nodes[at + 3]!) * 0.5 - nodes[at]!) * 0.10;
      }
      for (let pass = 0; pass < 3; pass += 1) {
        for (let at = base + 3; at < base + NODES * 3; at += 3) {
          const dx = nodes[at]! - nodes[at - 3]!;
          const dy = nodes[at + 1]! - nodes[at - 2]!;
          const dz = nodes[at + 2]! - nodes[at - 1]!;
          const d = Math.hypot(dx, dy, dz) || 1e-5;
          const fix = (link - d) / d;
          nodes[at] = nodes[at]! + dx * fix;
          nodes[at + 1] = nodes[at + 1]! + dy * fix;
          nodes[at + 2] = nodes[at + 2]! + dz * fix;
        }
      }
    }
  }
}
