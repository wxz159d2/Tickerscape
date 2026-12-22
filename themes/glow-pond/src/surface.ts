// What touches the still pond: falling leaves, water striders and the rings they
// leave. Positions are pixels of the 1600x900 view.
import { createRng, mix, SURGE_SECONDS } from "@tickerscape/theme-sdk/webgl";

export const RINGS = 9;
export const MAX_LEAVES = 34;
export const STRIDERS = 7;
/** Leaves that the gust of a volume surge brings down. */
const GUST_LEAVES = 26;
/** Open water where striders skate, clear of the log and the lily pads. */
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

export interface Strider {
  x: number;
  y: number;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  /** Progress of the skate, 1 when it rests. */
  skate: number;
  wait: number;
  presence: number;
}

/** Seconds between two leaves. */
export const leafInterval = (ripples: number): number => 46 * Math.pow(0.05, ripples);
/** Seconds a strider rests between two skates. */
const restSeconds = (ripples: number): number => mix(5.5, 0.9, ripples);

export class Surface {
  readonly rings: Ring[] = [];
  readonly leaves: Leaf[] = [];
  readonly striders: Strider[];
  private readonly rng = createRng(77);
  private nextLeaf = 0.5;
  private gusted = 0;

  constructor() {
    const { rng } = this;
    this.striders = Array.from({ length: STRIDERS }, (_, i) => {
      const x = mix(OPEN.x0, OPEN.x1, rng());
      const y = mix(OPEN.y0, OPEN.y1, rng());
      const presence = i < 1 + 0.5 * (STRIDERS - 1) ? 1 : 0;
      return { x, y, fromX: x, fromY: y, toX: x, toY: y, skate: 1, wait: rng() * 4, presence };
    });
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
    const right = rng() < 0.6;
    this.leaves.push({
      x: right ? mix(1090, 1520, rng()) : mix(900, 1100, rng()),
      y: right ? mix(120, 260, rng()) : 110,
      floor: mix(612, 800, rng()),
      age: 0,
      afloat: 0,
      size: mix(8, 14, rng()),
      seed: rng() * 9,
    });
  }

  /** `surge` is the time since a gust shook the trees, or -1. */
  step(dt: number, breeze: number, ripples: number, surge: number): void {
    if (dt <= 0) return;
    const { rng } = this;
    for (const ring of this.rings) ring.age += dt;

    this.nextLeaf -= dt / leafInterval(ripples);
    if (this.nextLeaf <= 0) {
      this.nextLeaf += 0.6 + rng() * 0.8;
      this.addLeaf();
    }
    const due = surge < 0 ? 0 : Math.min(GUST_LEAVES, Math.floor((surge / 3.2) * GUST_LEAVES) + 1);
    for (; this.gusted < due; this.gusted += 1) this.addLeaf();
    if (surge < 0) this.gusted = 0;
    const gust = surge < 0 ? 0 : Math.max(0, 1 - surge / (SURGE_SECONDS * 0.6));

    for (let i = this.leaves.length - 1; i >= 0; i -= 1) {
      const leaf = this.leaves[i]!;
      leaf.age += dt;
      if (leaf.y < leaf.floor) {
        leaf.y += dt * (52 + gust * 38 + 22 * Math.sin(leaf.age * 2.3 + leaf.seed));
        leaf.x +=
          dt *
          (Math.cos(leaf.age * 1.7 + leaf.seed) * 55 - breeze * 30 - gust * (60 + leaf.seed * 6));
        // Keep off the log and the banks.
        leaf.x += dt * (Math.max(0, 850 - leaf.x) - Math.max(0, leaf.x - 1440)) * 1.6;
        if (leaf.y >= leaf.floor) this.ring(leaf.x, leaf.floor, leaf.size > 11 ? 1 : 0.7);
      } else {
        leaf.afloat += dt;
        leaf.x -= dt * (3 + breeze * 8);
        if (leaf.afloat > AFLOAT_SECONDS) this.leaves.splice(i, 1);
      }
    }

    this.striders.forEach((s, i) => {
      const wanted = i < 1 + ripples * (STRIDERS - 1) ? 1 : 0;
      s.presence += (wanted - s.presence) * Math.min(1, dt * 0.6);
      if (s.skate < 1) {
        s.skate = Math.min(1, s.skate + dt * 2.2);
        const k = 1 - (1 - s.skate) ** 3;
        s.x = mix(s.fromX, s.toX, k);
        s.y = mix(s.fromY, s.toY, k);
        return;
      }
      s.wait -= dt;
      if (s.wait > 0) return;
      s.wait = restSeconds(ripples) * (0.5 + rng());
      if (s.presence > 0.5) this.ring(s.x, s.y + 2, 0.42);
      const angle = rng() * Math.PI * 2;
      const reach = mix(22, 62, rng());
      s.fromX = s.x;
      s.fromY = s.y;
      s.toX = Math.max(OPEN.x0, Math.min(OPEN.x1, s.x + Math.cos(angle) * reach));
      s.toY = Math.max(OPEN.y0, Math.min(OPEN.y1, s.y + Math.sin(angle) * reach * 0.34));
      s.skate = 0;
    });
  }

  /** 0..1: a leaf fades in under the trees and sinks at the end. */
  static leafStrength(leaf: Leaf): number {
    return Math.max(0, Math.min(1, leaf.age, (AFLOAT_SECONDS - leaf.afloat) / 2));
  }
}
