// Fireflies over the pond, in metres: x to the right, y above the water, z away.
import { createRng } from "@tickerscape/theme-sdk/webgl";

export const MAX_FIREFLIES = 72;
/** Camera of the painting: far bank at row 505, eye 1.6 m above the water. */
const FOCAL = 1400;
const HORIZON = 505;
const EYE = 1.6;

export interface Firefly {
  p: [number, number, number];
  v: [number, number, number];
  home: [number, number, number];
  seed: number;
  amber: boolean;
  /** 0..1 light right now. */
  light: number;
  /** Eases in and out, so a changing count never pops. */
  presence: number;
}

export interface Spot {
  x: number;
  y: number;
  scale: number;
}

export function toPicture(x: number, y: number, z: number): Spot {
  const scale = FOCAL / z;
  return { x: 800 + x * scale, y: HORIZON + (EYE - y) * scale, scale };
}

export class Swarm {
  readonly flies: Firefly[];
  private time = 0;

  constructor() {
    const rng = createRng(20);
    this.flies = Array.from({ length: MAX_FIREFLIES }, (_, i) => {
      // The first one is the fox's friend and stays in front of its nose.
      const z = i === 0 ? 8 : 6 + 20 * rng() ** 1.6;
      const home: [number, number, number] =
        i === 0
          ? [-0.6, 2.12, 8]
          : [(rng() * 1.5 - 0.62) * z * 0.6, 0.25 + rng() ** 1.5 * (1 + z * 0.07), z];
      return {
        p: [...home],
        v: [0, 0, 0],
        home,
        seed: rng() * 100,
        amber: i === 0 || rng() < 0.34,
        light: 0,
        presence: 0,
      };
    });
    for (let i = 0; i < 240; i += 1) this.step(1 / 30, 0.55, 0.3);
  }

  get friend(): Firefly {
    return this.flies[0]!;
  }

  step(dt: number, amount: number, breeze: number): void {
    if (dt <= 0) return;
    this.time += dt;
    const t = this.time;
    const count = 12 + amount * (MAX_FIREFLIES - 12);
    const hurry = 0.55 + breeze * 1.2;
    this.flies.forEach((f, i) => {
      f.presence += ((i < count ? 1 : 0) - f.presence) * Math.min(1, dt * 0.6);
      const s = f.seed;
      const reach = i === 0 ? 0.16 : 0.75 + (s % 1) * 0.9;
      const target = [
        f.home[0] + Math.sin(t * 0.21 * hurry + s) * reach + Math.sin(t * 0.53 + s * 2) * reach * 0.4,
        f.home[1] + Math.sin(t * 0.33 * hurry + s * 3) * reach * 0.45,
        f.home[2] + Math.sin(t * 0.17 + s * 5) * reach,
      ];
      for (let k = 0; k < 3; k += 1) {
        // Short darting turns on top of the slow wander.
        const dart = Math.sin(t * (2.1 + (s % 2)) + s * (k + 7)) * Math.sin(t * 0.7 + s * k) * 0.9;
        f.v[k]! += ((target[k]! - f.p[k]!) * 1.4 + dart * hurry * (i === 0 ? 0.35 : 1) - f.v[k]! * 1.5) * dt;
      }
      for (const o of this.flies) {
        const dx = f.p[0] - o.p[0];
        const dy = f.p[1] - o.p[1];
        const d = dx * dx + dy * dy + (f.p[2] - o.p[2]) ** 2;
        if (o !== f && d < 0.16) {
          f.v[0] += dx * dt * 5;
          f.v[1] += dy * dt * 5;
        }
      }
      for (let k = 0; k < 3; k += 1) f.p[k]! += f.v[k]! * dt;
      f.p[1] = Math.max(0.08, f.p[1]);
      f.p[2] = Math.max(5.2, f.p[2]);
      // Real fireflies glow in slow pulses with dark pauses.
      const beat = Math.sin(t * (0.9 + (s % 0.8)) + s * 6);
      const pulse = i === 0 ? 0.82 + 0.18 * beat : Math.max(0.06, beat * 0.75 + 0.35) ** 1.4;
      f.light = pulse * f.presence;
    });
  }
}
