// The volume surge event, which every theme shows in its own way (decision 0023).

/** Manifest name of the event. */
export const SURGE_EVENT = "volume_surge";
export const SURGE_SECONDS = 10;

/** Seconds since the surge started, or -1. `pulse` falls evenly from 1 to 0. */
export function surgeTime(pulse: number): number {
  return pulse > 0 ? (1 - Math.min(1, pulse)) * SURGE_SECONDS : -1;
}

/** 0..1 strength at `time` seconds: rises over `attack` seconds, then fades by the end. */
export function surgeLevel(time: number, attack = 0.8, fade = 4): number {
  if (time < 0) return 0;
  const x = Math.max(0, Math.min(1, time / attack, (SURGE_SECONDS - time) / fade));
  return x * x * (3 - 2 * x);
}
