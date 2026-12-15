export type Vec3 = readonly [number, number, number];

export const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

const mix3 = (a: Vec3, b: Vec3, t: number): Vec3 => [
  mix(a[0], b[0], t),
  mix(a[1], b[1], t),
  mix(a[2], b[2], t),
];

/** Three-stop ramp: 0 = falling market, 0.5 = flat, 1 = rising. */
export const ramp = (stops: readonly [Vec3, Vec3, Vec3], t: number): Vec3 =>
  t < 0.5 ? mix3(stops[0], stops[1], t * 2) : mix3(stops[1], stops[2], t * 2 - 1);

/** Small seeded generator (mulberry32), so every launch draws the same city. */
export function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function pick<T>(random: () => number, items: readonly [T, ...T[]]): T {
  return items[Math.floor(random() * items.length)] ?? items[0];
}
