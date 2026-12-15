// Decides where force and ink enter the water. Positions are 0..1 from the bottom left.
import { mix } from "@tickerscape/theme-sdk/webgl";

export const STREAMS = 5;
const BURST_JETS = 14;
const BURST_SECONDS = 0.45;

export interface Dab {
  x: number;
  y: number;
  radius: number;
  /** Velocity change (x, y, 0) or the amounts of the three pigments. */
  amount: readonly [number, number, number];
}

export interface Flow {
  /** 0..1: speed. */
  flow: number;
  /** 0..1: falling to rising. */
  warmth: number;
  /** 0..1: few to many streams. */
  streams: number;
  /** The `bloom` event: 1 at the start, 0 when gone. */
  bloom: number;
}

/** 0..1 weight of each stream, so streams fade in and out instead of popping. */
export function streamWeight(index: number, streams: number): number {
  return Math.max(0, Math.min(1, mix(2.5, STREAMS, streams) - index));
}

export class Currents {
  /** Accumulated, so a change of speed never makes a stream jump. */
  private phase = 9;
  private time = 20;
  private burstLeft = 0;
  private lastBloom = 0;

  advance(dt: number, f: Flow): { force: Dab[]; ink: Dab[] } {
    const force: Dab[] = [];
    const ink: Dab[] = [];
    this.time += dt;
    this.phase += dt * mix(0.14, 0.5, f.flow);
    const { phase, time } = this;
    // More streams share slightly more ink, so the water always stays mostly dark.
    const share = mix(1, 1.25, f.streams) / mix(2.5, STREAMS, f.streams);

    for (let i = 0; i < STREAMS; i += 1) {
      const weight = streamWeight(i, f.streams);
      if (weight === 0) continue;
      const offset = i * 2.4;
      const x = 0.5 + 0.33 * Math.sin(phase * (1 + i * 0.17) + offset);
      const y =
        mix(0.56, 0.44, f.warmth) + 0.27 * Math.sin(phase * (1.31 + i * 0.11) + offset * 1.7);
      const angle = phase * 2.1 + offset + Math.sin(time * 0.7 + i * 5);
      const push = mix(2, 8.5, f.flow) * dt * weight;
      force.push({
        x,
        y,
        radius: 0.055,
        amount: [Math.cos(angle) * push, Math.sin(angle) * push, 0],
      });

      const wave = Math.max(0, Math.min(1, (Math.sin(time * 0.43 + i * 1.9) - 0.45) / 0.3));
      const spark = mix(0.08, 0.75, wave * wave * (3 - 2 * wave));
      const amount = dt * 14.5 * share * weight;
      const body = amount * (1 - spark);
      ink.push({
        x,
        y,
        radius: 0.032,
        amount: i % 2 === 0 ? [body, 0, amount * spark] : [0, body, amount * spark],
      });
    }

    if (f.bloom > this.lastBloom + 0.01) this.burstLeft = BURST_SECONDS;
    this.lastBloom = f.bloom;
    if (this.burstLeft > 0) {
      this.burstLeft -= dt;
      this.burst(dt, force, ink);
    }
    return { force, ink };
  }

  /** A flower of light opens from the middle. */
  private burst(dt: number, force: Dab[], ink: Dab[]): void {
    for (let i = 0; i < BURST_JETS; i += 1) {
      const angle = (i / BURST_JETS) * Math.PI * 2 + 0.2;
      const dx = Math.cos(angle);
      const dy = Math.sin(angle);
      const at = { x: 0.5 + dx * 0.045, y: 0.5 + dy * 0.08 };
      const push = (i % 2 === 0 ? 11 : 7) * dt;
      force.push({ ...at, radius: 0.035, amount: [dx * push, dy * push, 0] });
      ink.push({ ...at, radius: 0.016, amount: [dt * 1.5, 0, dt * 6] });
    }
  }
}
