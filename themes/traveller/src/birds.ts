// Birds over the valley, in pixels of the 1600x900 view.
import { createRng, mix } from "@tickerscape/theme-sdk/webgl";

export const CIRCLING = 30;
/** Birds that a surge of volume makes rise from behind the hills. */
export const RISING = 70;

export interface Bird {
  x: number;
  y: number;
  size: number;
  /** Wing position, -1..1. */
  wing: number;
  presence: number;
}

/** How many birds circle for a given amount. */
export const birdCount = (amount: number): number => mix(1.5, CIRCLING, Math.pow(amount, 1.6));

export class Birds {
  readonly all: Bird[];
  private readonly rolls: { a: number; b: number; c: number }[];
  /** Accumulated, so a change of speed never makes a bird jump. */
  private round = 2;
  private time = 0;

  constructor() {
    const rng = createRng(53);
    this.rolls = Array.from({ length: CIRCLING + RISING }, () => ({
      a: rng(),
      b: rng(),
      c: rng(),
    }));
    const settled = birdCount(0.5);
    this.all = this.rolls.map((_, i) => ({
      x: 0,
      y: 0,
      size: 5,
      wing: 0,
      presence: i < settled ? 1 : 0,
    }));
    this.step(1e-6, 0.5, -1);
  }

  /** `surge` is the time since the large flock set off, or -1. */
  step(dt: number, amount: number, surge: number): void {
    if (dt <= 0) return;
    this.time += dt;
    this.round += dt * mix(0.13, 0.42, amount);
    const { time: t, round } = this;
    const count = birdCount(amount);
    // The whole flock drifts slowly over the valley.
    const cx = 455 + Math.sin(t * 0.045) * 130;
    const cy = 235 + Math.sin(t * 0.061 + 1) * 34;
    this.rolls.forEach(({ a, b, c }, i) => {
      const bird = this.all[i]!;
      // A few wing beats, then a glide.
      const bout = Math.sin(t * (0.6 + b * 0.5) + a * 40);
      const beat = Math.sin(t * (6.5 + c * 2) + a * 30);
      if (i < CIRCLING) {
        const angle = round * (0.85 + 0.3 * b) + a * 6.283;
        const wide = mix(70, 250, b);
        bird.x = cx + Math.cos(angle) * wide;
        bird.y =
          cy + Math.sin(angle) * wide * 0.26 + (c - 0.5) * 110 + Math.sin(t * 0.4 + a * 9) * 6;
        bird.size = mix(8, 15, 0.5 + 0.5 * Math.sin(angle)) * (0.8 + 0.4 * c);
        bird.wing = bout > 0 ? beat : 0.12;
        bird.presence += ((i < count ? 1 : 0) - bird.presence) * Math.min(1, dt * 0.5);
        return;
      }
      const age = surge - c * 2.2;
      if (surge < 0 || age <= 0) {
        bird.presence = 0;
        return;
      }
      // Up from behind the ridge, a turn over the valley, then away to the right.
      const away = age * (62 + b * 24) + age * age * 13;
      bird.x = 215 + a * 330 + away + Math.sin(age * 0.9 + a * 6) * 40;
      bird.y =
        505 -
        (250 + b * 130) * (1 - Math.exp(-age * 0.62)) -
        age * 9 +
        Math.sin(age * 1.7 + c * 20) * 13;
      bird.size = mix(7.5, 14, b);
      bird.wing = beat;
      bird.presence = Math.min(1, age * 1.5, Math.max(0, (9.9 - surge) / 1.8));
    });
  }
}
