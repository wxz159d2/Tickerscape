import type { SessionState } from "@tickerscape/contracts";

export interface ReplayKeyframe {
  /** Normalized progress through the scenario: 0..1 */
  at: number;
  session: SessionState;
  params: Record<string, number>;
  event?: { name: string; intensity: number };
}

export interface ReplayScenario {
  id: "rally-day" | "crash-day" | "sideways-day";
  durationMs: number;
  keyframes: ReplayKeyframe[];
}

/**
 * Built-in historical replay scenarios for theme acceptance testing
 * (docs/conventions/themes.md: rally day, crash day, sideways day).
 */
export const REPLAY_SCENARIOS: Record<ReplayScenario["id"], ReplayScenario> = {
  "rally-day": {
    id: "rally-day",
    durationMs: 24_000,
    keyframes: [
      {
        at: 0,
        session: "pre",
        params: {
          mood: 0.52,
          energy: 0.25,
          wind: 0.2,
          light: 0.55,
          weather: 0.15,
          calm: 0.5,
          volume: 0.35,
        },
      },
      {
        at: 0.25,
        session: "open",
        params: {
          mood: 0.72,
          energy: 0.65,
          wind: 0.55,
          light: 0.78,
          weather: 0.1,
          calm: 0.1,
          volume: 0.7,
        },
      },
      {
        at: 0.65,
        session: "open",
        params: {
          mood: 0.94,
          energy: 0.88,
          wind: 0.75,
          light: 0.95,
          weather: 0.05,
          calm: 0.05,
          volume: 0.95,
        },
        event: { name: "fireworks", intensity: 0.9 },
      },
      {
        at: 1,
        session: "post",
        params: {
          mood: 0.86,
          energy: 0.4,
          wind: 0.35,
          light: 0.85,
          weather: 0.08,
          calm: 0.45,
          volume: 0.5,
        },
      },
    ],
  },
  "crash-day": {
    id: "crash-day",
    durationMs: 24_000,
    keyframes: [
      {
        at: 0,
        session: "pre",
        params: {
          mood: 0.46,
          energy: 0.3,
          wind: 0.35,
          light: 0.45,
          weather: 0.3,
          calm: 0.4,
          volume: 0.45,
        },
      },
      {
        at: 0.3,
        session: "open",
        params: {
          mood: 0.22,
          energy: 0.82,
          wind: 0.85,
          light: 0.25,
          weather: 0.75,
          calm: 0.05,
          volume: 0.8,
        },
      },
      {
        at: 0.7,
        session: "open",
        params: {
          mood: 0.06,
          energy: 0.96,
          wind: 0.95,
          light: 0.12,
          weather: 0.95,
          calm: 0.0,
          volume: 0.97,
        },
        event: { name: "sickle_cut", intensity: 0.95 },
      },
      {
        at: 1,
        session: "closed",
        params: {
          mood: 0.14,
          energy: 0.2,
          wind: 0.3,
          light: 0.2,
          weather: 0.7,
          calm: 0.85,
          volume: 0.5,
        },
      },
    ],
  },
  "sideways-day": {
    id: "sideways-day",
    durationMs: 24_000,
    keyframes: [
      {
        at: 0,
        session: "open",
        params: {
          mood: 0.5,
          energy: 0.2,
          wind: 0.2,
          light: 0.55,
          weather: 0.2,
          calm: 0.35,
          volume: 0.5,
        },
      },
      {
        at: 0.35,
        session: "open",
        params: {
          mood: 0.55,
          energy: 0.28,
          wind: 0.25,
          light: 0.6,
          weather: 0.18,
          calm: 0.3,
          volume: 0.55,
        },
      },
      {
        at: 0.7,
        session: "open",
        params: {
          mood: 0.45,
          energy: 0.24,
          wind: 0.22,
          light: 0.5,
          weather: 0.24,
          calm: 0.32,
          volume: 0.42,
        },
      },
      {
        at: 1,
        session: "closed",
        params: {
          mood: 0.5,
          energy: 0.15,
          wind: 0.15,
          light: 0.52,
          weather: 0.2,
          calm: 0.8,
          volume: 0.5,
        },
      },
    ],
  },
};

export interface ReplaySample {
  session: SessionState;
  params: Record<string, number>;
}

/**
 * Linearly interpolates visual parameters at normalized progress (0..1) in a replay scenario.
 */
export function sampleReplay(scenario: ReplayScenario, progress: number): ReplaySample {
  const clamped = Math.max(0, Math.min(1, progress));
  const frames = scenario.keyframes;
  const first = frames[0];
  const last = frames[frames.length - 1];
  if (!first || !last) {
    return { session: "open", params: {} };
  }
  if (clamped <= first.at) {
    return { session: first.session, params: { ...first.params } };
  }
  if (clamped >= last.at) {
    return { session: last.session, params: { ...last.params } };
  }

  for (let i = 0; i < frames.length - 1; i += 1) {
    const a = frames[i];
    const b = frames[i + 1];
    if (!a || !b) continue;
    if (clamped >= a.at && clamped <= b.at) {
      const span = Math.max(1e-6, b.at - a.at);
      const t = (clamped - a.at) / span;
      const params: Record<string, number> = {};
      const keys = new Set([...Object.keys(a.params), ...Object.keys(b.params)]);
      for (const key of keys) {
        const va = a.params[key] ?? 0.5;
        const vb = b.params[key] ?? va;
        params[key] = va + (vb - va) * t;
      }
      return { session: t < 0.5 ? a.session : b.session, params };
    }
  }
  return { session: last.session, params: { ...last.params } };
}

/**
 * Events of the keyframes passed after `from`, up to and including `to`.
 * `to < from` means that the replay started over in between.
 */
export function replayEventsBetween(
  scenario: ReplayScenario,
  from: number,
  to: number,
): { name: string; intensity: number }[] {
  return scenario.keyframes.flatMap(({ at, event }) => {
    const passed = to < from ? at > from || at <= to : at > from && at <= to;
    return event && passed ? [event] : [];
  });
}
