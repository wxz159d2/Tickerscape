// The volume surge: a stream of fireflies leaves the reeds on the right bank, sweeps low
// over the pond and winds up towards the moon. Same space as the swarm, in metres.
import { createRng, mix } from "@tickerscape/theme-sdk/webgl";

export const STREAM_FLIES = 130;
/** Seconds one of them needs for the whole way; the last leaves `SPREAD` after the first. */
const FLIGHT = 5.6;
const SPREAD = 4.2;

type Point = readonly [number, number, number];

/** The way they fly: x to the right, y above the water, z away. */
const PATH: readonly Point[] = [
  [6.6, 0.1, 17],
  [5.0, 0.45, 15],
  [2.5, 0.5, 11.5],
  [0.75, 0.75, 9.5],
  [0.05, 1.7, 10],
  [0.9, 2.9, 12.5],
  [2.0, 4.3, 15.5],
  [2.9, 6.1, 19],
  [3.3, 7.6, 22],
];

/** Point of the way at `k`, 0..1. */
export function along(k: number): Point {
  const at = Math.max(0, Math.min(1, k)) * (PATH.length - 1);
  const i = Math.min(PATH.length - 2, Math.floor(at));
  const t = at - i;
  const [a, b, c, d] = [-1, 0, 1, 2].map(
    (o) => PATH[Math.max(0, Math.min(PATH.length - 1, i + o))]!,
  ) as [Point, Point, Point, Point];
  const axis = (n: 0 | 1 | 2) =>
    0.5 *
    (2 * b[n] +
      (c[n] - a[n]) * t +
      (2 * a[n] - 5 * b[n] + 4 * c[n] - d[n]) * t * t +
      (3 * b[n] - a[n] - 3 * c[n] + d[n]) * t * t * t);
  return [axis(0), axis(1), axis(2)];
}

export interface StreamFly {
  p: Point;
  /** 0..1 light right now. */
  light: number;
  /** Share of the usual size of a firefly. */
  size: number;
  amber: boolean;
  seed: number;
}

const rng = createRng(311);
const FLIES = Array.from({ length: STREAM_FLIES }, (_, i) => ({
  start: SPREAD * ((i + rng()) / STREAM_FLIES),
  pace: mix(0.9, 1.12, rng()),
  // Most keep to the middle of the stream, a few stray.
  off: rng() ** 1.7,
  turn: rng() * Math.PI * 2,
  size: mix(0.36, 1, rng() ** 1.8),
  amber: rng() < 0.3,
  seed: rng() * 100,
}));

/** The fireflies in the air `surge` seconds after the start; none when it is -1. */
export function streamAt(surge: number): StreamFly[] {
  if (surge < 0) return [];
  const out: StreamFly[] = [];
  for (const f of FLIES) {
    const k = ((surge - f.start) * f.pace) / FLIGHT;
    if (k <= 0 || k >= 1) continue;
    const [x, y, z] = along(k);
    // Narrow over the water, wider where they scatter among the stars.
    const wide = f.off * mix(0.5, 1.5, k * k) + 0.05;
    const turn = f.turn + surge * 1.1;
    const dart = 0.05 * Math.sin(surge * 5 + f.seed);
    const p: Point = [
      x + Math.cos(turn) * wide + dart,
      Math.max(0.06, y + Math.sin(turn) * wide * 0.55 + dart),
      z + Math.sin(turn * 0.7 + f.seed) * wide,
    ];
    const fade = Math.min(1, k / 0.1, (1 - k) / 0.38);
    const blink = 0.72 + 0.28 * Math.sin(surge * (2.4 + (f.seed % 1.5)) + f.seed);
    out.push({ p, light: fade * blink, size: f.size, amber: f.amber, seed: f.seed });
  }
  return out;
}

/** Where the middle of the stream is, for the fox to look at. */
export const streamHeart = (surge: number): Point => along((surge - SPREAD / 2) / FLIGHT);
