// Drops on the glass. x runs 0..aspect and y 0..1 from the bottom; radii share that scale.
import { createRng, mix } from "./math.ts";

const BEADS = 4200;
const BIG = 330;
export const DROP_COUNT = BEADS + BIG;
export const MAX_RADIUS = 0.024;

export interface Drop {
  x: number;
  y: number;
  r: number;
  /** Height relative to width. */
  stretch: number;
  seed: number;
  speed: number;
  big: boolean;
  /** Size factor; small beads grow in from 0 to 1. */
  age: number;
  hold: number;
  trail: number;
}

export class Water {
  readonly drops: Drop[];
  private readonly aspect: number;
  private readonly random = createRng(11);
  private nextBead = 0;

  constructor(aspect: number) {
    this.aspect = aspect;
    this.drops = Array.from({ length: DROP_COUNT }, (_, i) => this.create(i >= BEADS));
  }

  private create(big: boolean): Drop {
    const r = this.random;
    return {
      x: r() * this.aspect,
      y: r(),
      r: big ? mix(0.0055, 0.023, Math.pow(r(), 2.1)) : mix(0.0011, 0.005, Math.pow(r(), 2.6)),
      stretch: big ? mix(1.05, 1.3, r()) : mix(0.95, 1.12, r()),
      seed: r(),
      speed: 0,
      big,
      age: big ? 1 : r(),
      hold: r() * 14,
      trail: 0,
    };
  }

  advance(dt: number, rain: number): void {
    if (dt <= 0) return;
    for (const d of this.drops) {
      if (d.age < 1) d.age = Math.min(1, d.age + dt * 0.5);
      if (!d.big) continue;
      if (d.speed > 0) {
        this.slide(d, dt);
        continue;
      }
      d.hold -= dt * mix(0.4, 2.2, rain) * (d.r / 0.011);
      if (d.r < 0.018) d.r += dt * 0.00007 * mix(0.5, 2, rain);
      if (d.hold <= 0 && d.r > 0.0085) d.speed = 0.02;
    }
  }

  /** Stick and slip: a drop speeds up, catches on the glass, then runs again. */
  private slide(d: Drop, dt: number): void {
    const r = this.random;
    d.speed = Math.min(mix(0.12, 0.5, d.r / 0.018), d.speed + dt * 0.5);
    if (r() < dt * 1.1) d.speed *= 0.25;
    const step = d.speed * dt;
    d.y -= step;
    d.x += Math.sin(d.y * 34 + d.seed * 30) * step * 0.11;
    d.stretch = mix(1.2, 1.75, Math.min(1, d.speed * 2.5));
    d.trail += step;
    if (d.trail > 0.012 + r() * 0.03) {
      d.trail = 0;
      this.leaveBead(d);
      d.r *= 0.988;
    }
    this.swallow(d);
    if (d.r < 0.009) {
      d.speed = 0;
      d.hold = 6 + r() * 12;
    }
    if (d.y < -0.05) {
      Object.assign(d, this.create(true), { y: 0.5 + r() * 0.6, age: 0 });
      d.r *= 0.6;
    }
  }

  private leaveBead(from: Drop): void {
    const r = this.random;
    const bead = this.drops[this.nextBead];
    this.nextBead = (this.nextBead + 1) % BEADS;
    if (!bead) return;
    bead.x = from.x + (r() - 0.5) * from.r * 0.5;
    bead.y = from.y + from.r * 1.8;
    bead.r = from.r * mix(0.14, 0.36, r());
    bead.stretch = mix(1, 1.5, r());
    bead.seed = r();
    bead.age = 1;
  }

  /** A running drop absorbs the smaller ones it touches. */
  private swallow(d: Drop): void {
    for (const other of this.drops) {
      const dy = other.y - d.y;
      if (other === d || other.r > d.r || Math.abs(dy) > d.r * 1.5 || dy > d.r * 0.4) continue;
      const dx = other.x - d.x;
      if (dx * dx + dy * dy > (d.r + other.r) ** 2) continue;
      d.r = Math.min(MAX_RADIUS, Math.cbrt(d.r ** 3 + other.r ** 3 * 0.5));
      Object.assign(other, this.create(other.big), { age: 0 });
    }
  }
}
