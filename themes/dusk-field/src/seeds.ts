// Dandelion seeds on the air, in pixels of the 1600x900 view.
import { createRng, mix } from "@tickerscape/theme-sdk/webgl";

export const DRIFTING = 230;
/** Extra seeds that a surge of volume sweeps up from the field. */
export const SWEPT = 120;
const SPAN = 1760;

export interface Seed {
  x: number;
  y: number;
  /** 0 far away .. 1 close to the eye. */
  z: number;
  tilt: number;
  presence: number;
}

const rise = (t: number) => {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
};

/** How many seeds drift by for a given amount. */
export const seedCount = (amount: number): number => mix(5, DRIFTING, Math.pow(amount, 1.7));

export class Seeds {
  readonly all: Seed[];
  private readonly rolls: { x: number; y: number; z: number; r: number }[];
  /** Accumulated, so a change of speed never makes a seed jump. */
  private way = 0;
  private time = 0;

  constructor() {
    const rng = createRng(29);
    this.rolls = Array.from({ length: DRIFTING + SWEPT }, () => ({
      x: rng(),
      y: rng(),
      z: rng(),
      r: rng() * 100,
    }));
    this.all = this.rolls.map(() => ({ x: 0, y: 0, z: 0, tilt: 0, presence: 0 }));
    const settled = seedCount(0.5);
    this.all.forEach((s, i) => (s.presence = i < settled ? 1 : 0));
    this.step(1e-6, 0.5, 0.3, -1);
  }

  /** `surge` is the time since the gust that sweeps seeds up, or -1. */
  step(dt: number, amount: number, wind: number, surge: number): void {
    if (dt <= 0) return;
    this.time += dt;
    this.way += dt * (16 + amount * 58 + wind * 14);
    const { time: t } = this;
    const count = seedCount(amount);
    this.rolls.forEach((roll, i) => {
      const s = this.all[i]!;
      const sway = Math.sin(t * (0.5 + (roll.r % 0.4)) + roll.r);
      if (i < DRIFTING) {
        // Most seeds are far away; a few pass close by.
        s.z = roll.z ** 2.4;
        const near = 0.45 + s.z * 1.7;
        const x = roll.x * SPAN + this.way * near + sway * 16 * near;
        s.x = (x % SPAN) - 80;
        s.y = mix(250, 800, roll.y) + Math.sin(t * 0.31 + roll.r * 3) * 46 * near + sway * 8;
        s.tilt = 0.35 + sway * 0.4;
        s.presence += ((i < count ? 1 : 0) - s.presence) * Math.min(1, dt * 0.6);
        return;
      }
      // Swept seeds leave the ground one after another and climb in a loose spiral.
      const age = surge - (roll.r % 2.8);
      if (surge < 0 || age <= 0) {
        s.presence = 0;
        return;
      }
      s.z = roll.z ** 1.8 * 0.8;
      const turn = age * (1.5 + (roll.r % 0.9)) + roll.r;
      const wide = (26 + age * 24) * (0.6 + s.z);
      const lift = age * 34 + age * age * 13;
      s.x = 240 + roll.x * 1000 + age * (46 + roll.y * 42) + Math.cos(turn) * wide;
      s.y = 800 - roll.y * 150 - lift * (0.75 + s.z * 0.6) + Math.sin(turn) * wide * 0.35;
      s.tilt = 0.5 * Math.cos(turn);
      s.presence = rise(age * 1.6) * rise((9.8 - surge) / 2.4);
    });
  }
}
