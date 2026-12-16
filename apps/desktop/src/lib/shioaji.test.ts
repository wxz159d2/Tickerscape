import { describe, expect, it } from "vitest";
import { downloadProgressPct, formatDownloadSize, parseShioajiErrorCode } from "./shioaji.ts";

describe("shioaji service helpers", () => {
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
});
