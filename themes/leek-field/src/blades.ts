export interface LeekClump {
  /** Normalized picture-space x in [0, 1] (mapped via backdrop coverFit) */
  x: number;
  /** Normalized picture-space y in [0, 1] (WebGL bottom=0, top=1) */
  y: number;
  /** 0 (farthest terrace) to 1 (closest mid-lower furrow) */
  depth: number;
  /** Base clump height in picture-space fraction before `growth` scaling */
  height: number;
  /** Sprite atlas slot index: 0 (a), 1 (b), or 2 (c) */
  variant: number;
  /** Horizontal flip (+1 or -1) for natural variety */
  flip: number;
  /** Per-clump wind phase offset so neighboring clumps sway out of sync */
  phase: number;
  /** Deterministic seed in [0, 1) for density & subtle tint variation */
  seed: number;
}

interface FurrowRow {
  depth: number;
  count: number;
  xStart: number;
  xEnd: number;
  /** Evaluates picture-space y along the curved terrace furrow for u in [0, 1]. */
  curveY(u: number): number;
}

// Seven curved terrace furrows matching the plowed earth contours of G2-B (field.webp).
// Leaves the foreground bottom edge (< 0.08) and horizon/sky (> 0.46) completely unobstructed.
const TERRACE_ROWS: readonly FurrowRow[] = [
  {
    depth: 0.08,
    count: 52,
    xStart: 0.34,
    xEnd: 0.96,
    curveY: (u) => 0.415 + 0.024 * Math.sin(u * Math.PI * 0.9) + 0.018 * u,
  },
  {
    depth: 0.19,
    count: 64,
    xStart: 0.20,
    xEnd: 0.98,
    curveY: (u) => 0.372 + 0.044 * Math.sin(u * Math.PI * 0.88) + 0.016 * u,
  },
  {
    depth: 0.33,
    count: 72,
    xStart: 0.11,
    xEnd: 0.98,
    curveY: (u) => 0.324 + 0.058 * Math.sin(u * Math.PI * 0.88) + 0.008 * u,
  },
  {
    depth: 0.49,
    count: 76,
    xStart: 0.07,
    xEnd: 0.96,
    curveY: (u) => 0.272 + 0.068 * Math.sin(u * Math.PI * 0.86) - 0.006 * u,
  },
  {
    depth: 0.66,
    count: 74,
    xStart: 0.06,
    xEnd: 0.92,
    curveY: (u) => 0.214 + 0.074 * Math.sin(u * Math.PI * 0.84) - 0.016 * u,
  },
  {
    depth: 0.82,
    count: 68,
    xStart: 0.09,
    xEnd: 0.88,
    curveY: (u) => 0.156 + 0.068 * Math.sin(u * Math.PI * 0.82) - 0.020 * u,
  },
  {
    depth: 0.96,
    count: 58,
    xStart: 0.14,
    xEnd: 0.82,
    curveY: (u) => 0.102 + 0.056 * Math.sin(u * Math.PI * 0.80) - 0.018 * u,
  },
];

function seeded(i: number): number {
  const s = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * Generates deterministic realistic leek clumps planted along the curved
 * background terrace furrows of G2-B, sorted far-to-near for clean blending.
 */
export function generateFieldClumps(): LeekClump[] {
  const clumps: LeekClump[] = [];
  let idx = 0;

  for (const row of TERRACE_ROWS) {
    for (let i = 0; i < row.count; i += 1) {
      idx += 1;
      const u = (i + 0.15 + seeded(idx * 7 + 1) * 0.7) / row.count;
      // Gently thin out the left/right edges of each row so field boundaries feel organic
      const edgeProx = Math.min(u, 1 - u);
      if (edgeProx < 0.09 && seeded(idx * 7 + 8) > edgeProx / 0.09) continue;
      const edgeTaper = edgeProx < 0.12 ? 0.72 + (edgeProx / 0.12) * 0.28 : 1;
      const x = row.xStart + (row.xEnd - row.xStart) * u;
      const y = row.curveY(u) + (seeded(idx * 7 + 2) - 0.5) * 0.016;
      const persp = 0.15 + Math.pow(row.depth, 1.15) * 0.88;
      const height = 0.098 * persp * edgeTaper * (0.76 + seeded(idx * 7 + 3) * 0.44);

      clumps.push({
        x,
        y,
        depth: row.depth,
        height,
        variant: (idx + Math.floor(seeded(idx * 7 + 4) * 3)) % 3,
        flip: seeded(idx * 7 + 5) < 0.5 ? -1 : 1,
        phase: seeded(idx * 7 + 6) * Math.PI * 2,
        seed: seeded(idx * 7 + 7),
      });
    }
  }

  // Sort far-to-near (smaller depth first, then higher y) for proper painterly overlap
  clumps.sort((a, b) => a.depth - b.depth || b.y - a.y);
  return clumps;
}
