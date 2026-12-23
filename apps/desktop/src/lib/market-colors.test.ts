import { afterEach, describe, expect, it, vi } from "vitest";
import { loadColorChoice, resolveColors, saveColorChoice } from "./market-colors.ts";

afterEach(() => vi.unstubAllGlobals());

describe("market colors", () => {
  it("remembers a choice and ignores anything else", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    });
    expect(loadColorChoice()).toBe("auto");
    saveColorChoice("green-up");
    expect(loadColorChoice()).toBe("green-up");
    store.set("tickerscape.marketColors", "purple");
    expect(loadColorChoice()).toBe("auto");
  });

  it("follows the language unless chosen", () => {
    expect(resolveColors("auto", "zh-TW")).toBe("red-up");
    expect(resolveColors("auto", "en")).toBe("green-up");
    expect(resolveColors("green-up", "zh-TW")).toBe("green-up");
  });
});
