// What touches the still pond: falling leaves, fireflies that dip down to it and
// the rings they leave. Positions are pixels of the 1600x900 view.
import { createRng, mix } from "@tickerscape/theme-sdk/webgl";

export const RINGS = 9;
export const MAX_LEAVES = 12;
export const DIPPERS = 7;
/** Open water where fireflies dip, clear of the log and the lily pads. */
const OPEN = { x0: 812, x1: 1052, y0: 618, y1: 712 } as const;
const AFLOAT_SECONDS = 11;

export interface Ring {
  x: number;
  y: number;
  age: number;
  strength: number;
}

export interface Leaf {
  x: number;
  y: number;
  floor: number;
  age: number;
  /** Seconds on the water. */
  afloat: number;
  size: number;
  seed: number;
}

/** A firefly that comes down, touches the water once and rises again. */
export interface Dipper {
  x: number;
  /** The water row it touches. */
  y: number;
  drift: number;
  seed: number;
  /** Seconds since it appeared; negative while it waits. */
  age: number;
  touched: boolean;
}

const DIP_SECONDS = 4.4;
/** Seconds between two leaves. */
export const leafInterval = (ripples: number): number => 46 * Math.pow(0.05, ripples);
/** Seconds a dipper stays away between two visits. */
const awaySeconds = (ripples: number): number => mix(7, 1.2, ripples);

/** Where a dipper is: sideways and up from the point it touches, and its light. */
export function dipAt(d: Dipper): { x: number; up: number; light: number } {
  const k = Math.max(0, Math.min(1, d.age / DIP_SECONDS));
  const away = k * 2 - 1; // 0 when it touches the water
  const light = Math.min(1, k / 0.18, (1 - k) / 0.3);
  return {
    x: d.x + d.drift * away + Math.sin(d.age * 2.1 + d.seed) * 5 * Math.abs(away),
    up: 78 * Math.abs(away) ** 1.6,
    light: d.age > 0 ? light : 0,
  };
}

export class Surface {
  readonly rings: Ring[] = [];
  readonly leaves: Leaf[] = [];
  readonly dippers: Dipper[];
  private readonly rng = createRng(77);
  private nextLeaf = 0.5;

  constructor() {
    const { rng } = this;
    this.dippers = Array.from({ length: DIPPERS }, () => this.dipper(rng() * 6));
  }

  private dipper(wait: number): Dipper {
    const { rng } = this;
    return {
      x: mix(OPEN.x0, OPEN.x1, rng()),
      y: mix(OPEN.y0, OPEN.y1, rng()),
      drift: mix(24, 60, rng()) * (rng() < 0.5 ? -1 : 1),
      seed: rng() * 9,
      age: -wait,
      touched: false,
    };
  }

  private ring(x: number, y: number, strength: number): void {
    const ring = { x, y, age: 0, strength };
    if (this.rings.length < RINGS) {
      this.rings.push(ring);
      return;
    }
    // Replace the one that has faded most, so none disappears in plain sight.
    let weakest = 0;
    const left = (r: Ring) => r.strength * Math.exp(-r.age * mix(1.7, 0.55, r.strength));
    this.rings.forEach((r, i) => {
      if (left(r) < left(this.rings[weakest]!)) weakest = i;
    });
    if (left(this.rings[weakest]!) < 0.12) this.rings[weakest] = ring;
  }

  private addLeaf(): void {
    if (this.leaves.length >= MAX_LEAVES) return;
    const { rng } = this;
    // They let go of the willow twigs on the right.
    this.leaves.push({
      x: mix(1130, 1420, rng()),
      y: mix(150, 245, rng()),
      floor: mix(612, 800, rng()),
      age: 0,
      afloat: 0,
      size: mix(5, 8, rng()),
      seed: rng() * 9,
    });
  }

  step(dt: number, breeze: number, ripples: number): void {
    if (dt <= 0) return;
    const { rng } = this;
    for (const ring of this.rings) ring.age += dt;

    this.nextLeaf -= dt / leafInterval(ripples);
    if (this.nextLeaf <= 0) {
      this.nextLeaf += 0.6 + rng() * 0.8;
      this.addLeaf();
    }

    for (let i = this.leaves.length - 1; i >= 0; i -= 1) {
      const leaf = this.leaves[i]!;
      leaf.age += dt;
      if (leaf.y < leaf.floor) {
        leaf.y += dt * (46 + 20 * Math.sin(leaf.age * 2.3 + leaf.seed));
        leaf.x += dt * (Math.cos(leaf.age * 1.7 + leaf.seed) * 48 - breeze * 30);
        // Keep off the log and the banks.
        leaf.x += dt * (Math.max(0, 850 - leaf.x) - Math.max(0, leaf.x - 1440)) * 1.6;
        if (leaf.y >= leaf.floor) this.ring(leaf.x, leaf.floor, leaf.size > 6.5 ? 1 : 0.7);
      } else {
        leaf.afloat += dt;
        leaf.x -= dt * (3 + breeze * 8);
        if (leaf.afloat > AFLOAT_SECONDS) this.leaves.splice(i, 1);
      }
    }

    this.dippers.forEach((d, i) => {
      // Those that are not wanted finish their visit and then stay away.
      if (d.age <= 0 && i >= 1 + ripples * (DIPPERS - 1)) return;
      d.age += dt;
      if (!d.touched && d.age >= DIP_SECONDS / 2) {
        d.touched = true;
        this.ring(d.x, d.y, 0.55);
      }
      if (d.age >= DIP_SECONDS) {
        this.dippers[i] = this.dipper(awaySeconds(ripples) * (0.5 + rng()));
      }
    });
  }

  /** 0..1: a leaf fades in under the trees and sinks at the end. */
  static leafStrength(leaf: Leaf): number {
    return Math.max(0, Math.min(1, leaf.age, (AFLOAT_SECONDS - leaf.afloat) / 2));
  }
}
