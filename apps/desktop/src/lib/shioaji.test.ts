import type { ShioajiServiceState, WatchProblem } from "@tickerscape/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createShioajiRefreshController,
  downloadProgressPct,
  formatDownloadSize,
  parseShioajiErrorCode,
  resyncWatchlistAfterServiceRemoval,
  shouldPollShioajiPhase,
} from "./shioaji.ts";

function makeState(overrides: Partial<ShioajiServiceState> = {}): ShioajiServiceState {
  return {
    available: true,
    installed: true,
    version: "1.0.0",
    downloadUrl: "https://github.com/Sinotrade/Shioaji/releases/download/v1.0.0/shioaji.exe",
    downloadBytes: 42_000_000,
    programPath: "C:\\ProgramData\\Tickerscape\\shioaji\\shioaji.exe",
    phase: "stopped",
    problem: null,
    ...overrides,
  };
}

describe("shioaji service helpers", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("recognizes all fixed Shioaji service IPC error codes", () => {
    expect(parseShioajiErrorCode("unsupported_platform")).toBe("unsupported_platform");
    expect(parseShioajiErrorCode("download_failed")).toBe("download_failed");
    expect(parseShioajiErrorCode(new Error("checksum_mismatch"))).toBe("checksum_mismatch");
    expect(parseShioajiErrorCode("disk_error")).toBe("disk_error");
    expect(parseShioajiErrorCode("some unknown error")).toBeNull();
  });

  it("formats download sizes cleanly", () => {
    expect(formatDownloadSize(null)).toBe("—");
    expect(formatDownloadSize(512)).toBe("512 B");
    expect(formatDownloadSize(2048)).toBe("2 KB");
    expect(formatDownloadSize(45 * 1024 * 1024)).toBe("45.0 MB");
  });

  it("clamps download percentage to [0, 100]", () => {
    expect(downloadProgressPct(null)).toBe(0);
    expect(downloadProgressPct({ receivedBytes: 0, totalBytes: 0 })).toBe(0);
    expect(downloadProgressPct({ receivedBytes: 25, totalBytes: 100 })).toBe(25);
    expect(downloadProgressPct({ receivedBytes: 150, totalBytes: 100 })).toBe(100);
  });

  it("polls while phase is starting and stops once a problem or terminal state arrives", async () => {
    vi.useFakeTimers();
    const responses: ShioajiServiceState[] = [
      makeState({ phase: "starting", problem: null }),
      makeState({ phase: "starting", problem: null }),
      makeState({ phase: "failed", problem: "unreachable" }),
    ];
    let idx = 0;
    const fetchState = vi.fn(async () => responses[Math.min(idx++, responses.length - 1)]!);
    const updates: Array<ShioajiServiceState | null> = [];

    const controller = createShioajiRefreshController(
      fetchState,
      (s) => updates.push(s),
      1000,
    );

    expect(shouldPollShioajiPhase(responses[0]!)).toBe(true);
    expect(shouldPollShioajiPhase(responses[2]!)).toBe(false);

    await controller.refresh();
    expect(fetchState).toHaveBeenCalledTimes(1);
    expect(updates[0]?.phase).toBe("starting");

    await vi.advanceTimersByTimeAsync(1000);
    expect(fetchState).toHaveBeenCalledTimes(2);
    expect(updates[1]?.phase).toBe("starting");

    await vi.advanceTimersByTimeAsync(1000);
    expect(fetchState).toHaveBeenCalledTimes(3);
    expect(updates[2]?.phase).toBe("failed");
    expect(updates[2]?.problem).toBe("unreachable");

    // No further polling after terminal state
    await vi.advanceTimersByTimeAsync(3000);
    expect(fetchState).toHaveBeenCalledTimes(3);
    controller.dispose();
  });

  it("re-submits saved watchlist after service removal so service_not_installed surfaces", async () => {
    const reported: WatchProblem[] = [
      {
        asset: "TWSE:2330",
        provider: "shioaji",
        reason: "service_not_installed",
        detail: null,
      },
    ];
    const loadWatchlist = vi.fn(async () => ["TWSE:2330"]);
    const syncWatchlist = vi.fn(async () => reported);

    const problems = await resyncWatchlistAfterServiceRemoval(loadWatchlist, syncWatchlist);
    expect(loadWatchlist).toHaveBeenCalledTimes(1);
    expect(syncWatchlist).toHaveBeenCalledWith(["TWSE:2330"]);
    expect(problems).toEqual(reported);

    // Empty watchlist does not trigger unnecessary sync
    const emptySync = vi.fn(async () => []);
    await resyncWatchlistAfterServiceRemoval(async () => [], emptySync);
    expect(emptySync).not.toHaveBeenCalled();
  });
});
