import { describe, expect, it, vi } from "vitest";
import type { HostMessage, ThemeManifest } from "@tickerscape/contracts";
import { PerfBudget } from "./perf-budget.ts";
import { ThemeChannel, type MessageTransport } from "./host.ts";
import { clampUnit, filterParams } from "./filter.ts";

const MANIFEST: ThemeManifest = {
  id: "test-theme",
  version: "0.1.0",
  protocol: 0,
  entry: "index.html",
  defaultFps: 30,
  params: [
    { name: "mood", description: "Mood", default: 0.5 },
    { name: "wind", description: "Wind", default: 0.2 },
  ],
  events: [{ name: "fireworks", description: "Celebration" }],
};

function createMockTransport() {
  const sent: HostMessage[] = [];
  let listener: ((data: unknown) => void) | null = null;
  const transport: MessageTransport = {
    post(message) {
      sent.push(message);
    },
    onMessage(handler) {
      listener = handler;
      return () => {
        listener = null;
      };
    },
  };
  return {
    transport,
    sent,
    emit(data: unknown) {
      listener?.(data);
    },
  };
}

describe("filterParams", () => {
  it("drops undeclared keys and clamps values to 0..1", () => {
    const out = filterParams(MANIFEST, {
      mood: 1.8,
      wind: -0.4,
      apiKey: 0.5,
      price: 1050,
    });
    expect(out).toEqual({ mood: 1, wind: 0 });
    expect(clampUnit(Number.NaN, 0.5)).toBe(0.5);
  });
});

describe("ThemeChannel", () => {
  it("handshakes on ready, sends init + session, and filters params/events", () => {
    const mock = createMockTransport();
    const onReady = vi.fn();
    const channel = new ThemeChannel(mock.transport, {
      manifest: MANIFEST,
      locale: "zh-TW",
      onReady,
    });

    // Messages before ready are held until init
    channel.sendParams({ mood: 0.8, secret: 0.9 }, 1000);
    expect(mock.sent).toHaveLength(0);

    // Theme sends ready
    mock.emit({ type: "ready", protocol: 0 });
    expect(onReady).toHaveBeenCalledOnce();
    expect(mock.sent[0]).toEqual({
      type: "init",
      protocol: 0,
      locale: "zh-TW",
      params: { mood: 0.8, wind: 0.2 },
      fps: 30,
    });
    expect(mock.sent[1]).toEqual({ type: "session", state: "open" });

    // Allowed and disallowed events
    channel.sendEvent("fireworks", 1.5, 2000);
    channel.sendEvent("unknown_event", 1, 2001);
    expect(mock.sent[2]).toEqual({ type: "event", t: 2000, name: "fireworks", intensity: 1 });
    expect(mock.sent).toHaveLength(3);

    // Boss key freeze
    channel.setFreeze(true);
    expect(mock.sent[3]).toEqual({ type: "freeze", on: true });

    channel.dispose();
  });
});

describe("PerfBudget", () => {
  it("degrades FPS under sustained slow frames and recovers when comfortable", () => {
    const budget = new PerfBudget({
      baseFps: 30,
      steps: [30, 20, 15, 10],
      maxFrameMs: 28,
      degradeAfterSamples: 2,
      recoverAfterSamples: 3,
    });

    expect(budget.currentTargetFps).toBe(30);
    expect(budget.record({ fps: 18, frameMs: 42 })).toBeNull();
    expect(budget.record({ fps: 18, frameMs: 40 })).toBe(20);
    expect(budget.currentTargetFps).toBe(20);

    // Healthy samples trigger recovery
    expect(budget.record({ fps: 20, frameMs: 12 })).toBeNull();
    expect(budget.record({ fps: 20, frameMs: 12 })).toBeNull();
    expect(budget.record({ fps: 20, frameMs: 12 })).toBe(30);
    expect(budget.currentTargetFps).toBe(30);

    // External cap overrides effective FPS
    expect(budget.setExternalCap(15)).toBe(15);
    expect(budget.setExternalCap(null)).toBe(30);
  });

  it("does not treat a capped rate as overload", () => {
    const budget = new PerfBudget();
    budget.setExternalCap(15);
    for (let i = 0; i < 20; i += 1) expect(budget.record({ fps: 15, frameMs: 5 })).toBeNull();
    expect(budget.setExternalCap(null)).toBe(30);
  });
});
