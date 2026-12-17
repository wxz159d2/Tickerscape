// Birds over the field, in metres: x to the right, y above the ground, z away.
import { createRng } from "@tickerscape/theme-sdk/webgl";

export const MAX_BIRDS = 110;
const RESIDENT = 34;
const FOCAL = 1500;
export const HORIZON = 428;
const EYE = 3;

export interface Bird {
  p: [number, number, number];
  v: [number, number, number];
  seed: number;
  beat: number;
  /** 0 hidden .. 1 visible. */
  presence: number;
}

export function toPicture(p: readonly [number, number, number]) {
  const scale = FOCAL / p[2];
  return { x: 800 + p[0] * scale, y: HORIZON + (EYE - p[1]) * scale, scale };
}

export class Flock {
  readonly birds: Bird[];
  private time = 0;
  private wasEvent = false;

  constructor() {
    const rng = createRng(9);
    this.birds = Array.from({ length: MAX_BIRDS }, (_, i) => ({
      p: i < RESIDENT ? [rng() * 24 - 40, 34 + rng() * 8, 150 + rng() * 25] : [0, 0, 60],
      v: [6, 0, 0],
      seed: rng(),
      beat: rng() * 6,
      presence: 0,
    }));
    for (let i = 0; i < 500; i += 1) this.step(1 / 25, 0.5, 0.35, -1);
  }

  private steer(b: Bird, i: number, from: number, to: number, goal: readonly number[], pull: number, dt: number, wind: number): void {
    let n = 0;
    const centre = [0, 0, 0];
    const heading = [0, 0, 0];
    const push = [0, 0, 0];
    for (let j = from; j < to; j += 1) {
      const o = this.birds[j]!;
      if (j === i || o.presence < 0.05) continue;
      const dx = o.p[0] - b.p[0];
      const dy = o.p[1] - b.p[1];
      const dz = o.p[2] - b.p[2];
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > 196) continue;
      n += 1;
      centre[0]! += dx;
      centre[1]! += dy;
      centre[2]! += dz;
      heading[0]! += o.v[0];
      heading[1]! += o.v[1];
      heading[2]! += o.v[2];
      if (d2 < 7) {
        const k = 1 / (d2 + 0.4);
        push[0]! -= dx * k;
        push[1]! -= dy * k;
        push[2]! -= dz * k;
      }
    }
    for (let k = 0; k < 3; k += 1) {
      let a = (goal[k]! - b.p[k]!) * pull;
      if (n > 0) a += (centre[k]! / n) * 0.16 + (heading[k]! / n - b.v[k]!) * 0.7 + push[k]! * 3.4;
      a += Math.sin(this.time * (0.9 + b.seed) + b.seed * 40 + k * 2) * (1 + wind * 2);
      b.v[k]! += a * dt * (k === 1 ? 0.75 : 1);
    }
    const speed = Math.hypot(...b.v);
    const want = Math.max(7, Math.min(14, speed));
    for (let k = 0; k < 3; k += 1) {
      b.v[k]! *= want / Math.max(speed, 0.01);
      b.p[k]! += b.v[k]! * dt;
    }
    b.p[1] = Math.max(0.5, b.p[1]);
    // Climbing takes faster wing beats; going down is a glide.
    b.beat += dt * (9 + b.seed * 3 + Math.max(0, b.v[1]) * 1.6);
  }

  step(dt: number, amount: number, wind: number, event: number): void {
    if (dt <= 0) return;
    this.time += dt;
    const t = this.time;
    const count = 7 + amount * (RESIDENT - 7);
    // The resident flock circles widely: across the sunset, then out to the right and back.
    const a = t * 0.06;
    const home = [Math.sin(a) * 46 - 10, 24 + Math.sin(a * 2.3) * 7, 150 + Math.cos(a) * 45];
    for (let i = 0; i < RESIDENT; i += 1) {
      const b = this.birds[i]!;
      b.presence += ((i < count ? 1 : 0) - b.presence) * Math.min(1, dt * 0.5);
      this.steer(b, i, 0, RESIDENT, home, 0.1, dt, wind);
    }
    const rising = event >= 0;
    if (rising && !this.wasEvent) {
      for (let i = RESIDENT; i < MAX_BIRDS; i += 1) {
        const b = this.birds[i]!;
        b.p = [4 + (b.seed * 7919 % 1) * 30, 0.6, 58 + (b.seed * 104729 % 1) * 26];
        b.v = [1 + b.seed * 2, 8, b.seed - 0.5];
        b.presence = 0;
      }
    }
    this.wasEvent = rising;
    if (!rising) {
      for (let i = RESIDENT; i < MAX_BIRDS; i += 1) this.birds[i]!.presence = 0;
      return;
    }
    const turn = event * 0.75;
    const goal =
      event < 9
        ? [4 + Math.cos(turn) * 22, 12 + event * 0.7, 78 + Math.sin(turn) * 18]
        : [-160, 60, 260];
    for (let i = RESIDENT; i < MAX_BIRDS; i += 1) {
      const b = this.birds[i]!;
      const start = ((i - RESIDENT) / (MAX_BIRDS - RESIDENT)) * 1.4;
      if (event < start) continue;
      const leave = Math.min(1, Math.max(0, (16 - event) / 3));
      b.presence = Math.min(leave, b.presence + dt * 3);
      this.steer(b, i, RESIDENT, MAX_BIRDS, goal, event < 9 ? 0.3 : 0.1, dt, wind);
    }
  }
}
