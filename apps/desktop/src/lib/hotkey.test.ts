import { describe, expect, it } from "vitest";
import enSettings from "../../../../locales/en/settings.json";
import jaSettings from "../../../../locales/ja/settings.json";
import koSettings from "../../../../locales/ko/settings.json";
import zhCnSettings from "../../../../locales/zh-CN/settings.json";
import zhTwSettings from "../../../../locales/zh-TW/settings.json";
import { formatAcceleratorFromEvent, hotkeyErrorKey } from "./hotkey.ts";

describe("formatAcceleratorFromEvent", () => {
  it("formats modifier + letter and function key combinations", () => {
    expect(
      formatAcceleratorFromEvent({
        key: "B",
        code: "KeyB",
        ctrlKey: true,
        shiftKey: true,
        altKey: false,
        metaKey: false,
      }),
    ).toBe("Ctrl+Shift+B");

    expect(
      formatAcceleratorFromEvent({
        key: "F9",
        code: "F9",
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        metaKey: false,
      }),
    ).toBe("F9");

    expect(
      formatAcceleratorFromEvent({
        key: "9",
        code: "Digit9",
        ctrlKey: false,
        shiftKey: true,
        altKey: true,
        metaKey: false,
      }),
    ).toBe("Alt+Shift+9");
  });

  it("rejects modifier-only presses and bare non-function keys", () => {
    expect(
      formatAcceleratorFromEvent({
        key: "Control",
        code: "ControlLeft",
        ctrlKey: true,
        shiftKey: false,
        altKey: false,
        metaKey: false,
      }),
    ).toBeNull();

    expect(
      formatAcceleratorFromEvent({
        key: "a",
        code: "KeyA",
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        metaKey: false,
      }),
    ).toBeNull();
  });
});

describe("hotkeyErrorKey", () => {
  it("maps backend error codes to localized i18n keys", () => {
    expect(hotkeyErrorKey("hotkey_conflict")).toBe("settings.stealth.hotkeyConflict");
    expect(hotkeyErrorKey(new Error("invalid_hotkey"))).toBe("settings.stealth.hotkeyInvalid");
    expect(hotkeyErrorKey("hotkey_unavailable")).toBe("settings.stealth.hotkeyUnavailable");
    expect(hotkeyErrorKey("other")).toBe("settings.stealth.hotkeyError");
  });
});

describe("neutral shortcut strings across all 5 locales", () => {
  const bundles = [
    ["en", enSettings],
    ["zh-TW", zhTwSettings],
    ["zh-CN", zhCnSettings],
    ["ja", jaSettings],
    ["ko", koSettings],
  ] as const;

  const neutralKeys = [
    "settings.stealth.bossKeyHeading",
    "settings.stealth.bossKeyLabel",
    "settings.stealth.freezeNow",
    "settings.stealth.unfreeze",
    "settings.stealth.decodeFrozen",
    "settings.stealth.hotkeyTooltip",
  ] as const;

  const forbidden = [
    "boss",
    "stock",
    "market",
    "ticker",
    "crypto",
    "老闆",
    "老板",
    "ボスキー",
    "보스 키",
    "股市",
    "行情",
  ];

  it("never reveals financial or boss-key intent in default shortcut labels or tooltips", () => {
    for (const [locale, dict] of bundles) {
      for (const key of neutralKeys) {
        const value = dict[key].toLowerCase();
        for (const word of forbidden) {
          expect(value, `${locale} ${key} should not contain "${word}"`).not.toContain(word);
        }
      }
    }
  });
});
