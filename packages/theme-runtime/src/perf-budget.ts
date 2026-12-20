export interface PerfBudgetConfig {
  baseFps: number;
  steps: readonly number[];
  maxFrameMs: number;
  degradeAfterSamples: number;
  recoverAfterSamples: number;
}

export interface PerfSample {
  fps: number;
  frameMs: number;
}

const DEFAULT_CONFIG: PerfBudgetConfig = {
  baseFps: 30,
  steps: [30, 20, 15, 10],
  maxFrameMs: 28,
  degradeAfterSamples: 3,
  recoverAfterSamples: 8,
};

/**
 * Adaptive frame-rate budget controller for sandboxed themes.
 * Steps down FPS when frame times exceed budget, and recovers when headroom returns.
 */
export class PerfBudget {
  private readonly config: PerfBudgetConfig;
  private stepIndex = 0;
  private overBudgetStreak = 0;
  private healthyStreak = 0;
  private externalCap: number | null = null;
  private lastSample: PerfSample | null = null;

  constructor(partial: Partial<PerfBudgetConfig> = {}) {
    const merged: PerfBudgetConfig = {
      ...DEFAULT_CONFIG,
      ...partial,
      steps: partial.steps?.length
        ? [...partial.steps].sort((a, b) => b - a)
        : DEFAULT_CONFIG.steps,
    };
    this.config = merged;
    const initialIdx = this.config.steps.findIndex((s) => s <= this.config.baseFps);
    this.stepIndex = initialIdx >= 0 ? initialIdx : 0;
  }

  get currentTargetFps(): number {
    const stepped = this.config.steps[this.stepIndex] ?? this.config.baseFps;
    if (this.externalCap !== null) {
      return Math.max(0, Math.min(stepped, this.externalCap));
    }
    return stepped;
  }

  get latestSample(): PerfSample | null {
    return this.lastSample;
  }

  /**
   * Applies an external FPS cap (e.g. battery saver or occluded window).
   * Returns the new effective FPS if it changed, otherwise null.
   */
  setExternalCap(cap: number | null): number | null {
    const prev = this.currentTargetFps;
    this.externalCap = cap;
    const next = this.currentTargetFps;
    return next !== prev ? next : null;
  }

  /**
   * Feeds a `perf` telemetry sample from the theme.
   * Returns a new target FPS when the budget adjusts, or null if unchanged.
   */
  record(sample: PerfSample): number | null {
    this.lastSample = sample;
    // Under a cap, frames come slowly on purpose; that is not a sign of overload.
    const prevEffective = this.currentTargetFps;
    const current = prevEffective;

    const isSlow = sample.frameMs > this.config.maxFrameMs || sample.fps < current * 0.75;
    const isComfortable =
      sample.frameMs <= this.config.maxFrameMs * 0.65 && sample.fps >= current * 0.9;

    if (isSlow) {
      this.overBudgetStreak += 1;
      this.healthyStreak = 0;
      if (
        this.overBudgetStreak >= this.config.degradeAfterSamples &&
        this.stepIndex < this.config.steps.length - 1
      ) {
        this.stepIndex += 1;
        this.overBudgetStreak = 0;
      }
    } else if (isComfortable) {
      this.healthyStreak += 1;
      this.overBudgetStreak = 0;
      if (this.healthyStreak >= this.config.recoverAfterSamples && this.stepIndex > 0) {
        this.stepIndex -= 1;
        this.healthyStreak = 0;
      }
    } else {
      this.overBudgetStreak = 0;
      this.healthyStreak = 0;
    }

    const nextEffective = this.currentTargetFps;
    return nextEffective !== prevEffective ? nextEffective : null;
  }
}
