import { describe, expect, it } from "vitest";
import { defaultColorConvention, formatMessage, LOCALES } from "./i18n.ts";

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
});
