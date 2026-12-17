import { describe, expect, it } from "vitest";
import { PROBLEM_CODES, type LayerPackProblem } from "@tickerscape/contracts";
import {
  changeColorTone,
  defaultColorConvention,
  formatBytes,
  formatLayerProblem,
  formatMessage,
  formatPercent,
  formatPrice,
  LOCALES,
  localizeSymbol,
  resolveInitialLocale,
  trimDecimalZeros,
} from "./i18n.ts";

const SAMPLE_PROBLEMS: LayerPackProblem[] = [
  { code: "unrecognized_name", file: "photo.png" },
  { code: "not_png", file: "00-background.png", reason: "invalid header" },
  { code: "file_too_large", file: "00-background.png", bytes: 40 * 1024 * 1024 },
  { code: "pack_too_large", bytes: 150 * 1024 * 1024 },
  { code: "too_few_layers", count: 1 },
  { code: "too_many_layers", count: 9 },
  { code: "no_background" },
  { code: "multiple_backgrounds" },
  { code: "too_small", width: 1280, height: 720 },
  { code: "size_mismatch", file: "30-subject.png", width: 1920, height: 1080 },
  { code: "background_not_opaque", file: "00-background.png", ratio: 0.02 },
  { code: "layer_not_transparent", file: "30-subject.png", ratio: 0.01 },
  { code: "orphan_file", file: "30-subject.up.png" },
];

describe("desktop i18n", () => {
  it("supports all five locales with ICU number formatting", () => {
    for (const locale of LOCALES) {
      const text = formatMessage(locale, "status.providersCount", { count: 3 });
      expect(text).toContain("3");
      expect(text).not.toBe("status.providersCount");
    }
  });

  it("uses red-up for CJK locales and green-up for English", () => {
    expect(defaultColorConvention("zh-TW")).toBe("red-up");
    expect(defaultColorConvention("zh-CN")).toBe("red-up");
    expect(defaultColorConvention("ja")).toBe("red-up");
    expect(defaultColorConvention("ko")).toBe("red-up");
    expect(defaultColorConvention("en")).toBe("green-up");
  });

  it("localizes asset symbols and falls back to raw asset id", () => {
    expect(localizeSymbol("zh-TW", "TWSE:2330")).toBe("台積電");
    expect(localizeSymbol("en", "TWSE:2330")).toBe("TSMC");
    expect(localizeSymbol("ja", "BINANCE:BTCUSDT")).toBe("ビットコイン");
    expect(localizeSymbol("ko", "NASDAQ:NVDA")).toBe("엔비디아");
    expect(localizeSymbol("en", "UNKNOWN:XYZ")).toBe("UNKNOWN:XYZ");
  });

  it("formats percentages, prices, and byte sizes", () => {
    expect(formatPercent("en", 2.34)).toContain("+2.34%");
    expect(formatPrice("en", 1050.5, "USD")).toContain("1,050.5");
    expect(formatBytes("en", 40 * 1024 * 1024)).toBe("40 MB");
    expect(trimDecimalZeros("90500.00000000")).toBe("90500");
    expect(trimDecimalZeros("1050.5000")).toBe("1050.5");
    expect(trimDecimalZeros("0.004200")).toBe("0.0042");
    expect(changeColorTone(0, "red-up")).toBe("flat");
    expect(changeColorTone(0, "green-up")).toBe("flat");
    expect(changeColorTone(1.5, "red-up")).toBe("up");
    expect(changeColorTone(1.5, "green-up")).toBe("down");
  });

  it("localizes every layer-pack Problem code across all five locales", () => {
    expect(SAMPLE_PROBLEMS.map((p) => p.code).sort()).toEqual([...PROBLEM_CODES].sort());
    for (const locale of LOCALES) {
      for (const problem of SAMPLE_PROBLEMS) {
        const msg = formatLayerProblem(locale, problem);
        expect(msg).not.toContain("layerStudio.problem.");
        expect(msg.length).toBeGreaterThan(5);
      }
    }
  });

  it("keeps saved locale on startup instead of overwriting with system locale", () => {
    const kept = resolveInitialLocale("ja", "zh-TW");
    expect(kept).toEqual({ locale: "ja", shouldPersist: false });

    const fallback = resolveInitialLocale(null, "zh-TW");
    expect(fallback).toEqual({ locale: "zh-TW", shouldPersist: true });

    const invalid = resolveInitialLocale("fr-FR", "en");
    expect(invalid).toEqual({ locale: "en", shouldPersist: true });
  });
});
