import { describe, expect, it } from "vitest";
import { formatVolumeStatus } from "./volume-status.ts";

describe("formatVolumeStatus", () => {
  it("formats no_data and missing status as muted no-data label", () => {
    expect(formatVolumeStatus("zh-TW", undefined)).toEqual({
      tone: "muted",
      text: "無成交量資料",
    });
    expect(formatVolumeStatus("en", { state: "no_data" })).toEqual({
      tone: "muted",
      text: "No volume data",
    });
  });

  it("distinguishes traded volume from FX quote-tick activity", () => {
    expect(formatVolumeStatus("zh-TW", { state: "warming_up", isTicks: false })).toEqual({
      tone: "warming",
      text: "量能：暖機中",
    });
    expect(formatVolumeStatus("zh-TW", { state: "warming_up", isTicks: true })).toEqual({
      tone: "warming",
      text: "活躍度（報價次數）：暖機中",
    });
    expect(formatVolumeStatus("en", { state: "thin", isTicks: false })).toEqual({
      tone: "muted",
      text: "Volume: Thinly traded",
    });
    expect(formatVolumeStatus("zh-TW", { state: "thin", isTicks: true })).toEqual({
      tone: "muted",
      text: "活躍度（報價次數）：幾乎沒有成交",
    });
  });

  it("formats ready multiples and highlights surge >= 2.0x", () => {
    expect(formatVolumeStatus("zh-TW", { state: "ready", multiple: 1.35, isTicks: false })).toEqual({
      tone: "ready",
      text: "量能：1.4×",
    });
    expect(formatVolumeStatus("zh-TW", { state: "ready", multiple: 2.84, isTicks: true })).toEqual({
      tone: "surge",
      text: "活躍度（報價次數）：2.8×",
    });
    expect(formatVolumeStatus("en", { state: "ready", multiple: 12.4, isTicks: false })).toEqual({
      tone: "surge",
      text: "Volume: 12×",
    });
  });
});
