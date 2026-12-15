// The city outside: building shapes and every light in it. Coordinates are
// 0..1 from the bottom left; sizes are in pixels of a 1080-line picture.
import type { QuadBatch } from "./gl.ts";
import { createRng, mix, pick, type Vec3 } from "./math.ts";

/** Where the street disappears. */
export const VANISHING_POINT = [0.56, 0.36] as const;
const [VX, VY] = VANISHING_POINT;
const GROUND = VY - 0.05;

const WARM: readonly [Vec3, ...Vec3[]] = [
  [1, 0.72, 0.38],
  [1, 0.84, 0.6],
  [1, 0.6, 0.28],
  [0.75, 0.88, 1],
];
const NEON: readonly [Vec3, ...Vec3[]] = [
  [1, 0.22, 0.42],
  [0.15, 0.85, 1],
  [0.65, 0.35, 1],
  [0.2, 1, 0.65],
];

interface BuildingRow {
  /** Building count; must match `n` in SKYLINE_FS. */
  n: number;
  base: number;
  rise: number;
  jitter: number;
  seed: number;
  cols: number;
  floor: number;
  odds: number;
  size: number;
  power: number;
}

/** Back to front. */
// prettier-ignore
const ROWS: readonly BuildingRow[] = [
  { n: 34, base: 0.1, rise: 0.22, jitter: 0.16, seed: 3, cols: 5, floor: 0.014, odds: 0.4, size: 4.5, power: 0.6 },
  { n: 20, base: 0.12, rise: 0.5, jitter: 0.2, seed: 17, cols: 7, floor: 0.02, odds: 0.36, size: 8, power: 0.5 },
  { n: 11, base: -0.06, rise: 1.15, jitter: 0.22, seed: 31, cols: 10, floor: 0.03, odds: 0.3, size: 14, power: 0.34 },
];

interface Burst {
  x: number;
  y: number;
  color: Vec3;
}

const BURSTS: readonly Burst[] = [
  { x: 0.39, y: 0.76, color: [1, 0.72, 0.3] },
  { x: 0.68, y: 0.84, color: [1, 0.35, 0.5] },
  { x: 0.52, y: 0.88, color: [0.45, 0.8, 1] },
  { x: 0.76, y: 0.74, color: [1, 0.72, 0.3] },
];
const SPARKS = 46;

export const LIGHT_LAYOUT = [3, 3, 3] as const;
export const SKYLINE_SIZE = [64, 3] as const;
const CARS = 64;

interface Light {
  x: number;
  y: number;
  size: number;
  color: Vec3;
  power: number;
  /** Lights with a low order stay on when few are lit. */
  order: number;
}

interface Car {
  phase: number;
  away: boolean;
  lane: number;
  speed: number;
  order: number;
}

export class City {
  /** RGBA texels: roof height and the drop of its stepped corners. */
  readonly skyline = new Float32Array(SKYLINE_SIZE[0] * SKYLINE_SIZE[1] * 4);
  private readonly lights: Light[] = [];
  private readonly cars: Car[];
  private distance = 0;

  constructor() {
    const r = createRng(7);
    ROWS.forEach((row, depth) => this.buildRow(row, depth, r));
    for (let k = 0; k < 15; k += 1) {
      const z = Math.pow((k + r() * 0.35) / 15, 1.9);
      for (const side of [-1, 1]) {
        this.lights.push({
          x: VX + side * mix(0.018, 0.62, z),
          y: VY + mix(0.006, 0.3, z),
          size: mix(5, 30, z),
          color: [1, 0.66, 0.32],
          power: mix(1.5, 1.1, z),
          order: 0,
        });
      }
    }
    this.cars = Array.from({ length: CARS }, (_, i) => ({
      phase: r(),
      away: i % 2 === 0,
      lane: mix(0.1, 0.4, r()),
      speed: mix(0.7, 1.3, r()),
      order: i / CARS,
    }));
  }

  /** Enough for every light, its reflection, the traffic and the fireworks. */
  get capacity(): number {
    return this.lights.length * 2 + CARS * 4 + SPARKS * BURSTS.length;
  }

  private buildRow(row: BuildingRow, depth: number, r: () => number): void {
    const shape = createRng(row.seed);
    for (let i = 0; i < row.n; i += 1) {
      const spread = Math.pow(Math.abs((i + 0.5) / row.n - VX), 0.85);
      const roof = VY + row.base + row.rise * spread + (shape() - 0.5) * row.jitter;
      const step = (i * 7 + depth * 3) % 5 < 3 ? 0.02 + 0.015 * ((i * 5) % 4) : 0;
      this.skyline.set([roof, step], (depth * SKYLINE_SIZE[0] + i) * 4);
      this.addWindows(row, i, roof, step, r);
      if (depth > 0 && r() < 0.3) this.addNeonSign(row.n, i, depth, r);
    }
  }

  private addWindows(
    row: BuildingRow,
    i: number,
    roof: number,
    step: number,
    r: () => number,
  ): void {
    const top = Math.min(roof, 1.02);
    const bottom = VY - 0.025 + r() * 0.03;
    const floors = Math.max(1, Math.floor((top - bottom) / row.floor));
    const tint = pick(r, WARM);
    for (let a = 0; a < row.cols; a += 1) {
      const across = (a + 0.7) / (row.cols + 0.4);
      for (let b = 0; b < floors; b += 1) {
        if (r() > row.odds) continue;
        const y = bottom + (b + 0.5) * ((top - bottom) / floors);
        const outsideSteppedRoof = Math.abs(across - 0.5) > 0.28 && y > roof - step - 0.008;
        if (outsideSteppedRoof) continue;
        this.lights.push({
          x: (i + across) / row.n,
          y,
          size: row.size * mix(0.8, 1.15, r()),
          color: r() < 0.75 ? tint : pick(r, WARM),
          power: row.power * mix(0.3, 1.3, r() * r()),
          order: r(),
        });
      }
    }
  }

  private addNeonSign(buildings: number, i: number, depth: number, r: () => number): void {
    const [red, green, blue] = pick(r, NEON);
    const x = (i + 0.15 + r() * 0.7) / buildings;
    const y = VY + 0.03 + r() * 0.16;
    const length = 8 + Math.floor(r() * 14);
    const order = r() * 0.6;
    for (let k = 0; k < length; k += 1) {
      this.lights.push({
        x,
        y: y + k * 0.009,
        size: 7 + depth * 4,
        color: [red * 0.8 + 0.06, green * 0.8 + 0.06, blue * 0.8 + 0.06],
        power: 0.3,
        order,
      });
    }
  }

  /** Moves the traffic. Distance accumulates, so a speed change never makes cars jump. */
  advance(dt: number, traffic: number): void {
    this.distance += dt * 0.022 * mix(0.5, 3.2, traffic);
  }

  /** Writes all lights. `fireworks` runs from 1 (launch) down to 0 (gone). */
  fill(batch: QuadBatch, traffic: number, fireworks: number): void {
    batch.reset();
    for (const l of this.lights) {
      batch.push(l.x, l.y, l.size, ...l.color, l.power, l.order, 0);
      if (l.size > 11 && l.y < VY + 0.3) {
        const y = GROUND - (l.y - GROUND) * 0.75;
        batch.push(l.x, y, Math.max(l.size * 1.4, 16), ...l.color, l.power * 0.2, l.order, 1);
      }
    }
    for (const car of this.cars) this.fillCar(batch, car, traffic);
    if (fireworks > 0) this.fillFireworks(batch, 1 - fireworks);
  }

  private fillCar(batch: QuadBatch, car: Car, traffic: number): void {
    const visible = Math.min(1, Math.max(0, (mix(0.25, 1.05, traffic) - car.order) * 20));
    const z = (car.phase + this.distance * car.speed) % 1;
    const fade = visible * Math.min(1, Math.min(z, 1 - z) * 9);
    if (fade <= 0) return;
    const near = Math.pow(car.away ? 1 - z : z, 2.4);
    const x = VX + (car.away ? 1 : -1) * mix(0.004, car.lane * 1.25, near);
    const y = mix(GROUND + 0.012, -0.02, near);
    const color: Vec3 = car.away ? [1, 0.13, 0.07] : [1, 0.9, 0.72];
    const size = mix(4, 34, near);
    for (const side of [-1, 1]) {
      const lamp = x + side * mix(0.0015, 0.034, near);
      batch.push(lamp, y, size, ...color, fade * mix(1.3, 0.55, near), 0, 0);
      batch.push(lamp, y - mix(0.015, 0.2, near), size * 1.3, ...color, fade * 0.5, 0, 1);
    }
  }

  private fillFireworks(batch: QuadBatch, progress: number): void {
    BURSTS.forEach((burst, b) => {
      const age = (progress - b * 0.14) / 0.5;
      if (age <= 0 || age >= 1) return;
      const reach = 0.17 * (1 - Math.pow(1 - age, 3));
      const power = 1.5 * Math.pow(1 - age, 1.6) * Math.min(1, 0.15 + age * 4);
      for (let i = 0; i < SPARKS; i += 1) {
        // Golden-angle points on a sphere, seen from the front.
        const depth = 1 - (2 * (i + 0.5)) / SPARKS;
        const ring = Math.sqrt(1 - depth * depth) * reach;
        const angle = i * 2.39996 + b;
        const x = burst.x + (Math.cos(angle) * ring) / 1.78;
        const y = burst.y + Math.sin(angle) * ring - 0.06 * age * age;
        batch.push(x, y, 9, ...burst.color, power, 0, 0);
      }
    });
  }
}
