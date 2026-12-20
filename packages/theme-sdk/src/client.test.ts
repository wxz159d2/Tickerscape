import type { HostMessage } from "@tickerscape/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectTheme } from "./client.ts";

const REFRESH_MS = 1000 / 60;

/** A browser window whose screen refreshes at 60 Hz, on vitest's fake clock. */
function fakeWindow() {
  let listener: ((event: { data: unknown }) => void) | null = null;
  let requests = 0;
  const win = {
    parent: { postMessage: vi.fn() },
    addEventListener: (_: string, fn: typeof listener) => (listener = fn),
    removeEventListener: () => (listener = null),
    requestAnimationFrame: (fn: (now: number) => void) => {
      requests += 1;
      const next = (Math.floor(performance.now() / REFRESH_MS + 0.01) + 1) * REFRESH_MS;
      return setTimeout(() => fn(next), next - performance.now());
    },
    cancelAnimationFrame: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
  };
  return {
    win,
    send: (data: HostMessage) => listener?.({ data }),
    requests: () => requests,
  };
}

const init = (fps: number): HostMessage => ({
  type: "init",
  protocol: 0,
  locale: "en",
  params: {},
  fps,
});

describe("connectTheme frame pacing", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const start = (fps: number) => {
    const page = fakeWindow();
    vi.stubGlobal("window", page.win);
    const onFrame = vi.fn();
    const stop = connectTheme({ onFrame });
    page.send(init(fps));
    vi.advanceTimersByTime(500);
    onFrame.mockClear();
    const before = page.requests();
    return { ...page, onFrame, stop, woken: () => page.requests() - before };
  };

  it("holds the target rate without waking on every screen refresh", () => {
    const page = start(30);
    vi.advanceTimersByTime(2000);
    expect(page.onFrame.mock.calls.length).toBeGreaterThanOrEqual(56);
    expect(page.onFrame.mock.calls.length).toBeLessThanOrEqual(62);
    expect(page.woken()).toBeLessThanOrEqual(66);
  });

  it("does nothing at all while paused and resumes without a jump", () => {
    const page = start(30);
    page.send({ type: "fps", target: 0 });
    vi.advanceTimersByTime(60_000);
    expect(page.onFrame).not.toHaveBeenCalled();
    expect(page.woken()).toBe(0);
    page.send({ type: "fps", target: 30 });
    vi.advanceTimersByTime(100);
    expect(page.onFrame.mock.calls[0]?.[0].dtSeconds).toBeCloseTo(1 / 30);
  });

  it("draws one still picture when frozen, then sleeps", () => {
    const page = start(30);
    page.send({ type: "freeze", on: true });
    vi.advanceTimersByTime(10_000);
    expect(page.onFrame).toHaveBeenCalledTimes(1);
    expect(page.woken()).toBe(0);
    page.send({ type: "freeze", on: false });
    vi.advanceTimersByTime(1000);
    expect(page.onFrame.mock.calls.length).toBeGreaterThan(25);
  });

  it("stops after disconnecting", () => {
    const page = start(30);
    page.stop();
    vi.advanceTimersByTime(1000);
    expect(page.onFrame).not.toHaveBeenCalled();
  });
});
