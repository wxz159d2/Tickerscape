// Petals, golden flecks and now and then a few birds, in picture pixels.
import { createRng } from "@tickerscape/theme-sdk/webgl";
import { gustAt } from "./gust.ts";

export const PETALS = 46;
export const FLECKS = 110;

export interface Petal {
  x: number;
  y: number;
  /** 0.35 far away .. 1.5 close to the eye. */
  size: number;
  vx: number;
  vy: number;
  turn: number;
  flip: number;
  seed: number;
  presence: number;
}

export interface Fleck {
  x: number;
  y: number;
  size: number;
  seed: number;
  presence: number;
}

export class Petals {
  readonly petals: Petal[];
  readonly flecks: Fleck[];
  /** Progress of a passing group of birds, or -1. */
  birds = -1;
  birdY = 300;
  time = 0;
  private birdsAt = 12;
  private readonly rng = createRng(41);

  constructor() {
    const { rng } = this;
    this.petals = Array.from({ length: PETALS }, () => ({
      x: rng() * 1800 - 100,
      y: rng() * 800,
      size: 0.35 + rng() ** 2.2 * 1.15,
      vx: 0,
      vy: 0,
      turn: rng() * 6,
      flip: rng() * 6,
      seed: rng() * 100,
      presence: 0,
    }));
    this.flecks = Array.from({ length: FLECKS }, () => ({
      x: rng() * 1600,
      y: rng() ** 1.3 * 760,
      size: 0.8 + rng() ** 3 * 2.4,
      seed: rng() * 100,
      presence: 0,
    }));
    for (let i = 0; i < 200; i += 1) this.step(1 / 20, 0.35, 0.55, -9999);
  }

  step(dt: number, wind: number, sparkle: number, front: number): void {
    if (dt <= 0) return;
    this.time += dt;
    const t = this.time;
    const count = 7 + wind * 20;
    this.petals.forEach((p, i) => {
      const gust = gustAt(p.x, front);
      const wanted = i < count || gust > 0.25 ? 1 : 0;
      p.presence += (wanted - p.presence) * Math.min(1, dt * (wanted ? 1.6 : 0.5));
      // Light petals follow the air, with eddies that lift them now and then.
      const eddy = Math.sin(p.x * 0.006 + t * 0.7 + p.seed) + Math.sin(p.y * 0.011 - t * 0.5 + p.seed * 2);
      const ax = (36 + wind * 150 + gust * 520) * p.size + eddy * 16;
      const ay = (20 - wind * 14) * p.size + Math.cos(p.x * 0.008 + t * 0.9 + p.seed) * (22 + wind * 30) - gust * 90;
      const follow = Math.min(1, dt * 1.5);
      p.vx += (ax - p.vx) * follow;
      p.vy += (ay - p.vy) * follow;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const spin = 0.6 + Math.hypot(p.vx, p.vy) * 0.018;
      p.turn += dt * spin * (p.seed % 2 < 1 ? 0.6 : -0.6);
      p.flip += dt * spin * 1.7;
      if (p.x > 1660 || p.y > 940 || p.y < -60) {
        p.x = -50 - this.rng() * 80;
        p.y = this.rng() * 640;
      }
    });
    const lit = 22 + sparkle * (FLECKS - 22);
    this.flecks.forEach((f, i) => {
      f.presence += ((i < lit ? 1 : 0) - f.presence) * Math.min(1, dt * 0.5);
      const gust = gustAt(f.x, front);
      f.x += dt * (6 + wind * 26 + gust * 190 + Math.sin(t * 0.4 + f.seed) * 7);
      f.y += dt * (Math.sin(t * 0.55 + f.seed * 3) * 7 - 2 - gust * 25);
      if (f.x > 1620) f.x = -20;
      if (f.y < -10) f.y = 760;
    });
    if (this.birds >= 0) {
      this.birds += dt / 34;
      if (this.birds > 1) this.birds = -1;
    } else if ((this.birdsAt -= dt) < 0) {
      this.birds = 0;
      this.birdY = 250 + this.rng() * 130;
      this.birdsAt = 25 + this.rng() * 45;
    }
  }
}
