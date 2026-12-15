// Moving lights added over the still picture: traffic and fireworks. Coordinates
// are 0..1 from the bottom left; sizes are in pixels of a 1080-line picture.
import type { QuadBatch } from "./gl.ts";
import { createRng, mix, type Vec3 } from "./math.ts";

interface Burst {
  /** Offset from the vanishing point, where the sky is open. */
  dx: number;
  y: number;
  color: Vec3;
}

const BURSTS: readonly Burst[] = [
  { dx: -0.08, y: 0.78, color: [1, 0.72, 0.3] },
  { dx: 0.02, y: 0.88, color: [1, 0.35, 0.5] },
  { dx: -0.16, y: 0.9, color: [0.45, 0.8, 1] },
  { dx: -0.02, y: 0.72, color: [1, 0.72, 0.3] },
];
const SPARKS = 46;
const CARS = 64;

/** Position and size, colour, then power and kind (1 = streak on the wet road). */
export const LIGHT_LAYOUT = [3, 3, 2] as const;
export const LIGHT_CAPACITY = CARS * 4 + SPARKS * BURSTS.length;

interface Car {
  phase: number;
  away: boolean;
  lane: number;
  speed: number;
  order: number;
}

export class MovingLights {
  private readonly vx: number;
  private readonly horizon: number;
  private readonly cars: Car[];
  private distance = 0;

  /** The arguments say where the street disappears. */
  constructor(vx: number, vy: number) {
    this.vx = vx;
    this.horizon = vy - 0.012;
    const r = createRng(7);
    this.cars = Array.from({ length: CARS }, (_, i) => ({
      phase: r(),
      away: i % 2 === 0,
      lane: mix(0.1, 0.4, r()),
      speed: mix(0.7, 1.3, r()),
      order: i / CARS,
    }));
  }

  /** Moves the traffic. Distance accumulates, so a speed change never makes cars jump. */
  advance(dt: number, traffic: number): void {
    this.distance += dt * 0.022 * mix(0.5, 3.2, traffic);
  }

  /** Writes all lights. `fireworks` runs from 1 (launch) down to 0 (gone). */
  fill(batch: QuadBatch, traffic: number, fireworks: number): void {
    batch.reset();
    for (const car of this.cars) this.fillCar(batch, car, traffic);
    if (fireworks > 0) this.fillFireworks(batch, 1 - fireworks);
  }

  private fillCar(batch: QuadBatch, car: Car, traffic: number): void {
    const visible = Math.min(1, Math.max(0, (mix(0.25, 1.05, traffic) - car.order) * 20));
    const z = (car.phase + this.distance * car.speed) % 1;
    const fade = visible * Math.min(1, Math.min(z, 1 - z) * 9);
    if (fade <= 0) return;
    const near = Math.pow(car.away ? 1 - z : z, 2.4);
    const x = this.vx + (car.away ? 1 : -1) * mix(0.004, car.lane * 1.25, near);
    const y = mix(this.horizon + 0.012, -0.02, near);
    const color: Vec3 = car.away ? [1, 0.13, 0.07] : [1, 0.9, 0.72];
    const size = mix(4, 34, near);
    for (const side of [-1, 1]) {
      const lamp = x + side * mix(0.0015, 0.034, near);
      batch.push(lamp, y, size, ...color, fade * mix(1.3, 0.55, near), 0);
      batch.push(lamp, y - mix(0.015, 0.2, near), size * 1.3, ...color, fade * 0.5, 1);
    }
  }

  private fillFireworks(batch: QuadBatch, progress: number): void {
    BURSTS.forEach((burst, b) => {
      const age = (progress - b * 0.14) / 0.5;
      if (age <= 0 || age >= 1) return;
      const reach = 0.13 * (1 - Math.pow(1 - age, 3));
      const power = 1.5 * Math.pow(1 - age, 1.6) * Math.min(1, 0.15 + age * 4);
      for (let i = 0; i < SPARKS; i += 1) {
        // Golden-angle points on a sphere, seen from the front.
        const depth = 1 - (2 * (i + 0.5)) / SPARKS;
        const ring = Math.sqrt(1 - depth * depth) * reach;
        const angle = i * 2.39996 + b;
        const x = this.vx + burst.dx + (Math.cos(angle) * ring) / 1.78;
        const y = burst.y + Math.sin(angle) * ring - 0.06 * age * age;
        batch.push(x, y, 8, ...burst.color, power, 0);
      }
    });
  }
}
