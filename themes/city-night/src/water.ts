// Drops on the glass. x runs 0..aspect and y 0..1 from the bottom; radii share that scale.
import { createRng, mix, surgeLevel } from "@tickerscape/theme-sdk/webgl";

const BEADS = 5400;
const BIG = 640;
export const DROP_COUNT = BEADS + BIG;
export const MAX_RADIUS = 0.024;

/** Share of the drops that a given amount of rain keeps on the glass. */
const beadShare = (rain: number) => mix(0.06, 1, Math.pow(rain, 0.75));
const bigShare = (rain: number) => mix(0.03, 1, Math.pow(rain, 1.1));

/** Two drops can touch only within 2 * MAX_RADIUS, so neighbouring cells are enough. */
const CELL = MAX_RADIUS * 2;
/** Extra rows below and above the glass. */
const ROWS = Math.ceil(1 / CELL) + 4;

export interface Drop {
  x: number;
  y: number;
  r: number;
  /** Height relative to width. */
  stretch: number;
  seed: number;
  speed: number;
  big: boolean;
  /** 0..1: the drop stays on the glass while the share is above this. */
  order: number;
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
  private readonly columns: number;
  private cells: Drop[][] = [];
  /** Drops still to hit the glass, below one. */
  private hits = 0;

  constructor(aspect: number) {
    this.aspect = aspect;
    this.columns = Math.ceil(aspect / CELL) + 2;
    this.drops = Array.from({ length: DROP_COUNT }, (_, i) => this.create(i >= BEADS));
    this.drops.forEach((d, i) => {
      d.order = i < BEADS ? i / BEADS : (i - BEADS) / BIG;
      if (d.order >= (d.big ? bigShare(0.5) : beadShare(0.5))) d.age = 0;
    });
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
      order: 0,
      age: big ? 1 : r(),
      hold: r() * 14,
      trail: 0,
    };
  }

  /** `surge` is the time since a sudden shower began, or -1. */
  advance(dt: number, amount: number, surge = -1): void {
    if (dt <= 0) return;
    const shower = surgeLevel(surge, 0.5, 5);
    const rain = Math.max(amount, shower);
    const beads = beadShare(rain);
    const bigs = bigShare(rain);
    const grow = dt * mix(mix(0.25, 1, rain), 4, shower);
    this.sortIntoCells();
    for (const d of this.drops) {
      // Drops the rain no longer feeds dry up slowly.
      if (d.order >= (d.big ? bigs : beads) && d.speed <= 0) {
        d.age = Math.max(0, d.age - dt * 0.12);
        continue;
      }
      if (d.age < 1) d.age = Math.min(1, d.age + grow);
      if (!d.big) continue;
      if (d.speed > 0) {
        this.slide(d, dt * mix(0.85, 1.3, rain));
        continue;
      }
      d.hold -= dt * mix(0.25, 3.4, rain) * (d.r / 0.011);
      if (d.r < 0.018) d.r += dt * 0.00007 * mix(0.5, 2, rain);
      if (d.hold <= 0 && d.r > 0.0085) d.speed = 0.02;
    }
    this.hits += dt * (90 * Math.pow(rain, 3) + 260 * shower);
    for (; this.hits >= 1; this.hits -= 1) this.hit(shower);
  }

  /** A fresh drop strikes the glass; in a shower the heavy ones run at once. */
  private hit(shower: number): void {
    const r = this.random;
    const big = r() < mix(0.04, 0.12, shower);
    const d = this.drops[big ? BEADS + Math.floor(r() * BIG) : Math.floor(r() * BEADS)];
    if (!d || d.speed > 0) return;
    Object.assign(d, this.create(big), { order: d.order, age: 0.45 });
    if (!big) return;
    d.r = mix(0.009, 0.017, r());
    d.hold = r() < shower ? 0 : r() * 4;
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
      Object.assign(d, this.create(true), { order: d.order, y: 0.5 + r() * 0.6, age: 0 });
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

  private cellOf(d: Drop): [number, number] {
    const clamp = (v: number, size: number) => Math.max(0, Math.min(size - 1, Math.floor(v)));
    return [clamp(d.x / CELL + 1, this.columns), clamp(d.y / CELL + 2, ROWS)];
  }

  /** Once per step; drops move less than a cell in between. */
  private sortIntoCells(): void {
    this.cells = Array.from({ length: this.columns * ROWS }, () => []);
    for (const d of this.drops) {
      const [column, row] = this.cellOf(d);
      this.cells[row * this.columns + column]?.push(d);
    }
  }

  private *near(d: Drop): Generator<Drop> {
    const [column, row] = this.cellOf(d);
    for (let y = Math.max(0, row - 1); y <= Math.min(ROWS - 1, row + 1); y += 1) {
      for (let x = Math.max(0, column - 1); x <= Math.min(this.columns - 1, column + 1); x += 1) {
        yield* this.cells[y * this.columns + x] ?? [];
      }
    }
  }

  /** A running drop absorbs the smaller ones it touches. */
  private swallow(d: Drop): void {
    for (const other of this.near(d)) {
      const dy = other.y - d.y;
      if (
        other === d ||
        other.age <= 0 ||
        other.r > d.r ||
        Math.abs(dy) > d.r * 1.5 ||
        dy > d.r * 0.4
      )
        continue;
      const dx = other.x - d.x;
      if (dx * dx + dy * dy > (d.r + other.r) ** 2) continue;
      d.r = Math.min(MAX_RADIUS, Math.cbrt(d.r ** 3 + other.r ** 3 * 0.5));
      Object.assign(other, this.create(other.big), { order: other.order, age: 0 });
    }
  }
}
