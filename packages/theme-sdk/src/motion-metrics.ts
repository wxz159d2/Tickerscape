// 16x9 grid motion metrics for the dev-only Motion Inspector (W08h Step 0).

export const MOTION_GRID_COLS = 16;
export const MOTION_GRID_ROWS = 9;

export interface MotionDiffReport {
  cols: number;
  rows: number;
  totalCells: number;
  changedCells: number;
  /** Fraction (0..1) of 16x9 cells whose mean RGB delta >= threshold. */
  changedCellRatio: number;
  /** Whole-frame mean per-channel RGB delta (0..255). */
  meanDelta: number;
  /** Highest cell mean RGB delta (0..255). */
  maxCellDelta: number;
  /** Per-cell mean RGB delta (length = cols * rows) for heatmap overlay. */
  cellDeltas: number[];
}

/**
 * Compares two RGBA frame buffers of identical dimensions across a 16x9 grid.
 * `cellThreshold` defaults to `0.5` (out of 255) so subtle real motion counts
 * while identical / frozen frames report exact 0.
 */
export function computeGridMotionDiff(
  frameA: Uint8ClampedArray,
  frameB: Uint8ClampedArray,
  width: number,
  height: number,
  cellThreshold = 0.5,
  cols = MOTION_GRID_COLS,
  rows = MOTION_GRID_ROWS,
): MotionDiffReport {
  const totalCells = cols * rows;
  const cellSums = new Float64Array(totalCells);
  const cellCounts = new Uint32Array(totalCells);

  if (width <= 0 || height <= 0 || frameA.length !== frameB.length) {
    return {
      cols,
      rows,
      totalCells,
      changedCells: 0,
      changedCellRatio: 0,
      meanDelta: 0,
      maxCellDelta: 0,
      cellDeltas: new Array<number>(totalCells).fill(0),
    };
  }

  let totalSum = 0;
  let totalPixels = 0;

  for (let y = 0; y < height; y += 1) {
    const row = Math.min(rows - 1, Math.floor((y * rows) / height));
    const rowOffset = row * cols;
    for (let x = 0; x < width; x += 1) {
      const col = Math.min(cols - 1, Math.floor((x * cols) / width));
      const idx = (y * width + x) * 4;
      const dr = Math.abs(frameA[idx]! - frameB[idx]!);
      const dg = Math.abs(frameA[idx + 1]! - frameB[idx + 1]!);
      const db = Math.abs(frameA[idx + 2]! - frameB[idx + 2]!);
      const delta = (dr + dg + db) / 3;

      const cellIdx = rowOffset + col;
      cellSums[cellIdx] = cellSums[cellIdx]! + delta;
      cellCounts[cellIdx] = cellCounts[cellIdx]! + 1;
      totalSum += delta;
      totalPixels += 1;
    }
  }

  const cellDeltas = new Array<number>(totalCells);
  let changedCells = 0;
  let maxCellDelta = 0;

  for (let i = 0; i < totalCells; i += 1) {
    const count = cellCounts[i]!;
    const avg = count > 0 ? cellSums[i]! / count : 0;
    cellDeltas[i] = avg;
    if (avg >= cellThreshold) changedCells += 1;
    if (avg > maxCellDelta) maxCellDelta = avg;
  }

  return {
    cols,
    rows,
    totalCells,
    changedCells,
    changedCellRatio: totalCells > 0 ? changedCells / totalCells : 0,
    meanDelta: totalPixels > 0 ? totalSum / totalPixels : 0,
    maxCellDelta,
    cellDeltas,
  };
}
