import { describe, expect, it } from "vitest";
import enSettings from "../../../../locales/en/settings.json";
import jaSettings from "../../../../locales/ja/settings.json";
import koSettings from "../../../../locales/ko/settings.json";
import zhCnSettings from "../../../../locales/zh-CN/settings.json";
import zhTwSettings from "../../../../locales/zh-TW/settings.json";
import {
  createHotkeyRecorder,
  DEFAULT_BOSS_HOTKEY,
  formatAcceleratorFromEvent,
  hotkeyErrorKey,
} from "./hotkey.ts";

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

describe("createHotkeyRecorder", () => {
  it("focuses input and suspends OS hotkey on start, captures combo, and saves", async () => {
    let focused = 0;
    const suspended: boolean[] = [];
    const saved: string[] = [];
    let latest = { recording: false, draft: DEFAULT_BOSS_HOTKEY, active: DEFAULT_BOSS_HOTKEY, errorKey: null as string | null };

    const rec = createHotkeyRecorder(DEFAULT_BOSS_HOTKEY, {
      focusInput: () => {
        focused += 1;
      },
      setSuspended: (s) => {
        suspended.push(s);
      },
      save: async (acc) => {
        saved.push(acc);
      },
      onStateChange: (s) => {
        latest = s;
      },
    });

    await rec.startRecording();
    expect(focused).toBe(1);
    expect(suspended).toEqual([true]);
    expect(latest.recording).toBe(true);

    let prevented = false;
    await rec.handleKeydown({
      key: "F10",
      code: "F10",
      ctrlKey: true,
      altKey: true,
      shiftKey: false,
      metaKey: false,
      preventDefault: () => {
        prevented = true;
      },
    });
    expect(prevented).toBe(true);
    expect(saved).toEqual(["Ctrl+Alt+F10"]);
    expect(latest).toEqual({
      recording: false,
      draft: "Ctrl+Alt+F10",
      active: "Ctrl+Alt+F10",
      errorKey: null,
    });
  });

  it("cancels recording on blur and restores active hotkey on registration conflict", async () => {
    const suspended: boolean[] = [];
    let latest = { recording: false, draft: "Ctrl+Alt+Shift+F9", active: "Ctrl+Alt+Shift+F9", errorKey: null as string | null };

    const rec = createHotkeyRecorder("Ctrl+Alt+Shift+F9", {
      focusInput: () => {},
      setSuspended: (s) => {
        suspended.push(s);
      },
      save: async () => {
        throw new Error("hotkey_conflict");
      },
      onStateChange: (s) => {
        latest = s;
      },
    });

    await rec.startRecording();
    await rec.stopRecording();
    expect(suspended).toEqual([true, false]);
    expect(latest.recording).toBe(false);

    // Failed registration restores draft to the actually active hotkey and resumes OS hotkey
    await rec.startRecording();
    const ok = await rec.commit("Ctrl+Shift+B");
    expect(ok).toBe(false);
    expect(latest.draft).toBe("Ctrl+Alt+Shift+F9");
    expect(latest.active).toBe("Ctrl+Alt+Shift+F9");
    expect(latest.errorKey).toBe("settings.stealth.hotkeyConflict");
    expect(suspended).toEqual([true, false, true, false]);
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
