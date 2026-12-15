const SCALES = [1, 0.8, 0.6, 0.45] as const;
const WINDOW_FRAMES = 60;
/** Longer gaps are pauses (full-screen app, sleep), not slow drawing. */
const PAUSE_SECONDS = 0.5;

/** Lowers the resolution when the GPU cannot hold the requested frame rate. */
export class QualityGovernor {
  private level = 0;
  private frames = 0;
  private seconds = 0;
  private warmedUp = false;

  get scale(): number {
    return SCALES[this.level] ?? SCALES[0];
  }

  /** Returns true when the scale changed. */
  record(dtSeconds: number, targetFps: number): boolean {
    if (dtSeconds <= 0 || dtSeconds > PAUSE_SECONDS || targetFps <= 0) return false;
    this.frames += 1;
    this.seconds += dtSeconds;
    if (this.frames < WINDOW_FRAMES) return false;
    const slow = (this.seconds / this.frames) * targetFps > 1.4;
    this.frames = 0;
    this.seconds = 0;
    // The first window includes shader compilation.
    const judge = this.warmedUp;
    this.warmedUp = true;
    if (!judge || !slow || this.level === SCALES.length - 1) return false;
    this.level += 1;
    this.warmedUp = false;
    return true;
  }
}

/** Canvas size in device pixels, limited so 4K screens do not cost four times as much. */
export function canvasSize(
  cssWidth: number,
  cssHeight: number,
  pixelRatio: number,
  scale: number,
  maxWidth = 2560,
): [number, number] {
  const ratio = Math.min(pixelRatio, maxWidth / Math.max(1, cssWidth)) * scale;
  return [Math.max(1, Math.round(cssWidth * ratio)), Math.max(1, Math.round(cssHeight * ratio))];
}
