// Procedural celestial & lake micro-events for starry-lake:
// - Irregular small shooting stars, from one in a minute or two to one every few seconds
// - `meteor_shower` event cascade (6..10 bright meteors over ~5.5s)
// - Organic cabin lantern & window flicker

export interface Meteor {
  active: boolean;
  /** Start position in plate UV (bottom-up). */
  x0: number;
  y0: number;
  /** Velocity in UV / second. */
  vx: number;
  vy: number;
  age: number;
  duration: number;
  brightness: number;
}

export const MAX_METEORS = 8;

/** How many times faster than usual small meteors come; 0.5 is the usual rate. */
export function meteorRate(meteors: number): number {
  return meteors < 0.5 ? 0.4 + meteors * 1.2 : 1 + 8 * Math.pow(meteors * 2 - 1, 1.5);
}

function fract(x: number): number {
  return x - Math.floor(x);
}

/** Deterministic PRNG so animations are reproducible and never use Math.random(). */
class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = seed;
  }
  next(): number {
    this.s = fract(Math.sin(this.s * 127.1 + 311.7) * 43758.5453123);
    return this.s;
  }
  range(lo: number, hi: number): number {
    return lo + (hi - lo) * this.next();
  }
}

export class SkySimulation {
  private readonly rng = new Rng(17.31);
  readonly meteors: Meteor[] = Array.from({ length: MAX_METEORS }, () => ({
    active: false,
    x0: 0,
    y0: 0,
    vx: 0,
    vy: 0,
    age: 0,
    duration: 1,
    brightness: 1,
  }));

  private time = 0;
  private nextSpontaneousMeteor = 9.0; // first surprise arrives fairly early
  private showerRemaining = 0;
  private showerCooldown = 0;
  private lastShowerPulse = 0;
  private lanternGlow = 0.85;

  /**
   * Advances meteors and cabin lantern flicker.
   * When `dt === 0` (frozen), state stays completely still.
   */
  step(dt: number, starlight: number, meteorShowerPulse: number, meteors = 0.5): void {
    if (dt <= 0) return;
    this.time += dt;

    // Trigger meteor shower burst on rising edge of `meteorShowerPulse`
    if (meteorShowerPulse > 0.7 && this.lastShowerPulse <= 0.7) {
      this.showerRemaining = 8;
      this.showerCooldown = 0;
    }
    this.lastShowerPulse = meteorShowerPulse;

    if (this.showerRemaining > 0) {
      this.showerCooldown -= dt;
      if (this.showerCooldown <= 0) {
        this.spawnMeteor(1.15);
        this.showerRemaining -= 1;
        this.showerCooldown = this.rng.range(0.28, 0.72);
      }
    }

    // Irregular small shooting stars (every 18..45s at the usual rate)
    this.nextSpontaneousMeteor -= dt * meteorRate(meteors);
    if (this.nextSpontaneousMeteor <= 0) {
      this.spawnMeteor(0.85 + starlight * 0.3);
      this.nextSpontaneousMeteor = this.rng.range(18, 45);
    }

    for (const m of this.meteors) {
      if (!m.active) continue;
      m.age += dt;
      if (m.age >= m.duration) {
        m.active = false;
      }
    }

    // Organic warm cabin lantern flicker (shared by cabin glow + lake reflection!)
    const f1 = Math.sin(this.time * 3.7) * 0.08;
    const f2 = Math.sin(this.time * 9.3 + 1.1) * 0.045;
    const f3 = Math.sin(this.time * 17.1 + 2.7) * 0.025;
    const slow = Math.sin(this.time * 0.65) * 0.06;
    this.lanternGlow = Math.max(
      0.45,
      Math.min(1.25, 0.72 + starlight * 0.32 + f1 + f2 + f3 + slow),
    );
  }

  private spawnMeteor(brightness: number): void {
    const slot = this.meteors.find((m) => !m.active) ?? this.meteors[0]!;
    slot.active = true;
    slot.x0 = this.rng.range(0.25, 0.88);
    slot.y0 = this.rng.range(0.72, 0.96);
    const speed = this.rng.range(0.22, 0.36);
    const angle = this.rng.range(-2.65, -2.2); // streaking diagonally down-left across sky
    slot.vx = Math.cos(angle) * speed;
    slot.vy = Math.sin(angle) * speed * 0.72;
    slot.age = 0;
    slot.duration = this.rng.range(0.85, 1.45);
    slot.brightness = brightness;
  }

  get currentLanternGlow(): number {
    return this.lanternGlow;
  }

  get activeMeteorCount(): number {
    let n = 0;
    for (const m of this.meteors) {
      if (m.active) n += 1;
    }
    return n;
  }

  /** Packs up to 4 most visible meteors as uniform vec4 pairs `(headX, headY, tailX, tailY)` + intensity. */
  packMeteors(): { segments: number[]; alphas: number[] } {
    const segments: number[] = [];
    const alphas: number[] = [];
    for (let i = 0; i < MAX_METEORS; i += 1) {
      const m = this.meteors[i]!;
      if (!m.active) {
        segments.push(0, 0, 0, 0);
        alphas.push(0);
        continue;
      }
      const p = m.age / m.duration;
      const headX = m.x0 + m.vx * m.age;
      const headY = m.y0 + m.vy * m.age;
      const tailLag = Math.min(m.age, 0.5);
      const tailX = headX - m.vx * tailLag;
      const tailY = headY - m.vy * tailLag;
      const fade = Math.sin(Math.min(1, p) * Math.PI);
      segments.push(headX, headY, tailX, tailY);
      alphas.push(fade * m.brightness);
    }
    return { segments, alphas };
  }
}
