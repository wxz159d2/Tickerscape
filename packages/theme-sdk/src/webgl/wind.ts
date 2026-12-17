// Shared wind field for living themes: one causal wind drives grass, mist,
// water ripples, petals, and cloth so every layer reacts to the same gusts.

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

export interface WindSample {
  /** Horizontal wind velocity (positive = rightward, ~0.18..1.6). */
  vx: number;
  /** Vertical / crosswind component (~-0.25..0.25). */
  vy: number;
  /** Overall normalized intensity 0.18..1.0 (never drops to 0 unless frozen). */
  strength: number;
  /** Transient gust pulse 0..1 that sweeps across layers. */
  gust: number;
  /** Integrated wind phase for smooth shader advection without jumps. */
  phase: number;
}

export interface WindInput {
  /** Market volatility 0..1 (higher = stronger, livelier gusts). */
  volatility: number;
  /** Calm factor 0..1 (1 when market is closed/flat; still keeps gentle breeze). */
  calm?: number;
  /** Extra gust impulse 0..1 (e.g. from theme event). */
  eventGust?: number;
}

/**
 * Stateful wind field that integrates phase smoothly as volatility changes,
 * preventing sudden jumps or backward motion in shaders.
 */
export class WindField {
  private phase = 0;
  private gustTime = 0;
  private smoothedStrength = 0.28;
  private lastSample: WindSample = {
    vx: 0.28,
    vy: 0.02,
    strength: 0.28,
    gust: 0,
    phase: 0,
  };

  /**
   * Advances the wind field by `dt` seconds. When `frozen` is true, returns the
   * exact previous sample without advancing time.
   */
  step(dt: number, input: WindInput, frozen = false): WindSample {
    if (frozen || dt <= 0) return this.lastSample;

    const vol = clamp(input.volatility, 0, 1);
    const calm = clamp(input.calm ?? 0, 0, 1);
    const eventGust = clamp(input.eventGust ?? 0, 0, 1);

    // Baseline breeze stays alive (>= 0.20) even when market is closed/calm.
    const baseTarget = lerp(0.26 + vol * 0.62, 0.2 + vol * 0.22, calm);
    const targetStrength = clamp(baseTarget + eventGust * 0.45, 0.2, 1.0);
    const alpha = 1 - Math.exp(-dt / 1.8);
    this.smoothedStrength = lerp(this.smoothedStrength, targetStrength, alpha);

    this.gustTime += dt * (0.45 + this.smoothedStrength * 0.9);
    const rawGust =
      0.5 +
      0.32 * Math.sin(this.gustTime * 1.13) +
      0.18 * Math.sin(this.gustTime * 2.71 + 1.4);
    const gust = clamp(Math.pow(clamp(rawGust, 0, 1), 1.6) * (0.35 + vol * 0.65) + eventGust * 0.6, 0, 1);

    const speed = this.smoothedStrength * (0.85 + gust * 0.65);
    this.phase += dt * speed;

    const angle = Math.sin(this.gustTime * 0.37) * 0.14;
    const vx = Math.cos(angle) * speed;
    const vy = Math.sin(angle) * speed * 0.4;

    this.lastSample = {
      vx,
      vy,
      strength: this.smoothedStrength,
      gust,
      phase: this.phase,
    };
    return this.lastSample;
  }

  /**
   * Evaluates local spatial wind sway at normalized scene coordinates `(x, y)`
   * so gusts travel across reeds, trees, and grass as a coherent wave rather
   * than rigid whole-layer oscillation.
   */
  sampleSpatial(x: number, y: number, sample: WindSample = this.lastSample): number {
    const wave =
      Math.sin(x * 5.2 - sample.phase * 2.6 + y * 1.3) * 0.6 +
      Math.sin(x * 11.7 - sample.phase * 4.4 - y * 2.1) * 0.28 +
      Math.sin(x * 2.3 - sample.phase * 1.1) * 0.12;
    return (sample.vx * 0.55 + wave * (0.25 + sample.gust * 0.55)) * sample.strength;
  }

  get current(): WindSample {
    return this.lastSample;
  }
}
