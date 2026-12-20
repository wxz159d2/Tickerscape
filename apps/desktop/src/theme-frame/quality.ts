import type { QualityLevel } from "@tickerscape/contracts";

const SCALES = [1, 0.8, 0.6, 0.45] as const;
/** GPU time one frame may take. At 30 fps this keeps the GPU idle about two thirds of the time. */
const GPU_BUDGET_MS = 12;
/** Saving GPU time alone never goes below this step; only a missed frame rate does. */
const LOWEST_FOR_BUDGET = 2;
const GPU_SAMPLES = 12;
/** Measurements to skip after a change, while new buffers are created. */
const GPU_SETTLE = 3;
/** Windows in a row that must leave room before the resolution goes back up. */
const CALM_WINDOWS = 8;
const MAX_CALM_WINDOWS = 512;
const WINDOW_FRAMES = 60;
/** Longer gaps are pauses (full-screen app, sleep), not slow drawing. */
const PAUSE_SECONDS = 0.5;

/** The finest resolution step each choice allows. */
const FINEST: Record<QualityLevel, number> = { auto: 0, low: 2, medium: 1, high: 0 };

const median = (values: number[]): number =>
  values.sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

/**
 * Picks the resolution from the measured GPU time of a frame, and from the frame rate
 * where GPU time cannot be measured or something else holds drawing up.
 */
export class QualityGovernor {
  private level = 0;
  private frames = 0;
  private seconds = 0;
  private warmedUp = false;
  private gpu: number[] = [];
  private skip = GPU_SETTLE;
  private calm = 0;
  private calmNeeded = CALM_WINDOWS;
  private raised = false;
  private choice: QualityLevel = "auto";

  get scale(): number {
    return SCALES[this.level] ?? SCALES[0];
  }

  /** The user's choice. Only `auto` follows the GPU time; a missed frame rate always counts. */
  setChoice(choice: QualityLevel): void {
    this.choice = choice;
    this.calmNeeded = CALM_WINDOWS;
    this.raised = false;
    this.moveTo(FINEST[choice]);
  }

  /** `gpuMs` is a new measurement or null. Returns true when the scale changed. */
  record(dtSeconds: number, targetFps: number, gpuMs: number | null = null): boolean {
    if (dtSeconds <= 0 || dtSeconds > PAUSE_SECONDS || targetFps <= 0) return false;
    return this.recordFrameRate(dtSeconds, targetFps) || this.recordGpu(gpuMs);
  }

  private recordFrameRate(dtSeconds: number, targetFps: number): boolean {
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
    return this.change(1);
  }

  private recordGpu(gpuMs: number | null): boolean {
    if (gpuMs === null || this.choice !== "auto") return false;
    if (this.skip > 0) {
      this.skip -= 1;
      return false;
    }
    this.gpu.push(gpuMs);
    if (this.gpu.length < GPU_SAMPLES) return false;
    const typical = median(this.gpu);
    this.gpu = [];
    if (typical > GPU_BUDGET_MS) {
      this.calm = 0;
      return this.level < LOWEST_FOR_BUDGET && this.change(1);
    }
    const finer = SCALES[this.level - 1];
    if (finer === undefined) return false;
    // Cost grows at most with the number of pixels.
    const expected = typical * (finer / this.scale) ** 2;
    this.calm = expected < GPU_BUDGET_MS * 0.8 ? this.calm + 1 : 0;
    return this.calm >= this.calmNeeded && this.change(-1);
  }

  private change(step: 1 | -1): boolean {
    if (step === -1) {
      this.raised = true;
    } else if (this.raised) {
      // Going up did not last, so wait longer before trying again.
      this.raised = false;
      this.calmNeeded = Math.min(MAX_CALM_WINDOWS, this.calmNeeded * 2);
    }
    this.moveTo(this.level + step);
    return true;
  }

  private moveTo(level: number): void {
    this.level = level;
    this.frames = 0;
    this.seconds = 0;
    this.warmedUp = false;
    this.gpu = [];
    this.skip = GPU_SETTLE;
    this.calm = 0;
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
