// Small, irregular movements that make the painted fox look alive.
import { createRng } from "@tickerscape/theme-sdk/webgl";

const bump = (t: number, length: number) =>
  t < 0 || t > length ? 0 : Math.sin((t / length) * Math.PI);

export class Fox {
  breath = 0;
  /** Radians; positive looks up. */
  head = 0;
  /** 0 open, 1 closed. */
  blink = 0;
  tail = 0;
  earLeft = 0;
  earRight = 0;

  private readonly rng = createRng(5);
  private time = 0;
  private blinkAt = 2.5;
  private earAt = 4;
  private earSide = 0;
  private wagAt = 6;

  step(dt: number, lookX: number, lookY: number): void {
    if (dt <= 0) return;
    this.time += dt;
    const t = this.time;
    // Breathing in is quicker than breathing out.
    const cycle = (t / 3.6) % 1;
    this.breath = cycle < 0.42 ? Math.sin((cycle / 0.42) * Math.PI * 0.5) : Math.cos(((cycle - 0.42) / 0.58) * Math.PI * 0.5);

    const aim = Math.max(-0.035, Math.min(0.035, (410 - lookY) * 0.0011 + (lookX - 690) * 0.0002));
    this.head += (aim - this.head) * Math.min(1, dt * 1.1);

    const since = t - this.blinkAt;
    this.blink = Math.min(1, bump(since, 0.24) * 1.4);
    // Sometimes a second blink follows right away.
    if (since > 0.24) this.blinkAt = t + (this.rng() < 0.2 ? 0.12 : 2.4 + this.rng() * 5);

    const ear = t - this.earAt;
    const flick = bump(ear, 0.16) - 0.4 * bump(ear - 0.16, 0.2) + 0.6 * bump(ear - 0.36, 0.16);
    this.earLeft = this.earSide === 0 ? flick : flick * 0.15;
    this.earRight = this.earSide === 1 ? flick : flick * 0.15;
    if (ear > 0.6) {
      this.earAt = t + 3 + this.rng() * 8;
      this.earSide = this.rng() < 0.5 ? 0 : 1;
    }

    const wag = t - this.wagAt;
    this.tail = Math.sin(t * 0.9) * 0.35 + Math.sin(wag * 3.4) * bump(wag, 3.7);
    if (wag > 3.7) this.wagAt = t + 5 + this.rng() * 10;
  }
}
