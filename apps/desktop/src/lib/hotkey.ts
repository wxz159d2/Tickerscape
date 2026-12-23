/**
 * Utilities for capturing and validating global shortcut accelerators
 * compatible with `tauri-plugin-global-shortcut` (ADR 0018).
 */

const MODIFIER_KEYS = new Set(["Control", "Shift", "Alt", "Meta"]);

function normalizeKeyToken(e: Pick<KeyboardEvent, "key" | "code">): string | null {
  if (MODIFIER_KEYS.has(e.key)) return null;

  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(e.key)) {
    return e.key;
  }
  if (/^Key([A-Z])$/.test(e.code)) {
    return e.code.slice(3);
  }
  if (/^Digit([0-9])$/.test(e.code)) {
    return e.code.slice(5);
  }

  const special: Record<string, string> = {
    Space: "Space",
    Escape: "Escape",
    Tab: "Tab",
    Backspace: "Backspace",
    Delete: "Delete",
    Insert: "Insert",
    Home: "Home",
    End: "End",
    PageUp: "PageUp",
    PageDown: "PageDown",
    ArrowUp: "Up",
    ArrowDown: "Down",
    ArrowLeft: "Left",
    ArrowRight: "Right",
    Minus: "-",
    Equal: "=",
    BracketLeft: "[",
    BracketRight: "]",
    Backslash: "\\",
    Semicolon: ";",
    Quote: "'",
    Comma: ",",
    Period: ".",
    Slash: "/",
    Backquote: "`",
  };
  if (e.code in special) {
    return special[e.code]!;
  }
  if (e.key.length === 1 && /[a-zA-Z0-9]/.test(e.key)) {
    return e.key.toUpperCase();
  }
  return null;
}

/**
 * Formats a `KeyboardEvent` into a Tauri accelerator string (e.g. `Ctrl+Shift+B`),
 * returning `null` if only modifiers were pressed or if a non-function key lacks modifiers.
 */
export function formatAcceleratorFromEvent(
  e: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "shiftKey" | "altKey" | "metaKey">,
): string | null {
  const key = normalizeKeyToken(e);
  if (!key) return null;

  const mods: string[] = [];
  if (e.ctrlKey) mods.push("Ctrl");
  if (e.altKey) mods.push("Alt");
  if (e.shiftKey) mods.push("Shift");
  if (e.metaKey) mods.push("Super");

  const isFunctionKey = /^F([1-9]|1[0-9]|2[0-4])$/.test(key);
  if (mods.length === 0 && !isFunctionKey) {
    return null;
  }

  return [...mods, key].join("+");
}

export const DEFAULT_BOSS_HOTKEY = "Ctrl+Alt+Shift+F9";
export const DEFAULT_PEEK_HOTKEY = "Ctrl+Alt+Shift+F10";

/** Maps a `set_boss_hotkey` IPC error code to its `settings.json` locale message key. */
export function hotkeyErrorKey(err: unknown): string {
  const code = err instanceof Error ? err.message : String(err);
  if (code === "hotkey_conflict") return "settings.stealth.hotkeyConflict";
  if (code === "invalid_hotkey") return "settings.stealth.hotkeyInvalid";
  if (code === "hotkey_unavailable") return "settings.stealth.hotkeyUnavailable";
  return "settings.stealth.hotkeyError";
}

export interface HotkeyRecorderDeps {
  focusInput: () => void | Promise<void>;
  setSuspended: (suspended: boolean) => void | Promise<void>;
  save: (accelerator: string) => Promise<void>;
  onStateChange: (state: {
    recording: boolean;
    draft: string;
    active: string;
    errorKey: string | null;
  }) => void;
}

/**
 * Coordinates shortcut recording lifecycle:
 * - Starting recording suspends the OS hotkey and focuses the input so keydowns are captured.
 * - Blurring the input or pressing Escape cancels recording and resumes the OS hotkey.
 * - A failed save restores `draft` back to the actually active shortcut and resumes if needed.
 */
export function createHotkeyRecorder(initialActive: string, deps: HotkeyRecorderDeps) {
  let recording = false;
  let active = initialActive;
  let draft = initialActive;

  const notify = (errorKey: string | null = null) => {
    deps.onStateChange({ recording, draft, active, errorKey });
  };

  return {
    syncActive(nextActive: string) {
      active = nextActive;
      draft = nextActive;
      notify();
    },
    setDraft(nextDraft: string) {
      draft = nextDraft;
      notify();
    },
    async startRecording() {
      if (recording) return;
      recording = true;
      notify();
      await deps.setSuspended(true);
      await deps.focusInput();
    },
    async stopRecording() {
      if (!recording) return;
      recording = false;
      draft = active;
      notify();
      await deps.setSuspended(false);
    },
    async commit(nextAccelerator: string): Promise<boolean> {
      const trimmed = nextAccelerator.trim();
      const wasRecording = recording;
      recording = false;
      draft = trimmed;
      notify();
      try {
        await deps.save(trimmed);
        active = trimmed;
        draft = trimmed;
        notify();
        return true;
      } catch (err) {
        draft = active;
        if (wasRecording) {
          await deps.setSuspended(false);
        }
        notify(hotkeyErrorKey(err));
        return false;
      }
    },
    async handleKeydown(
      e: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "shiftKey" | "altKey" | "metaKey"> & {
        preventDefault: () => void;
      },
    ): Promise<boolean> {
      if (!recording) return false;
      e.preventDefault();
      if (e.key === "Escape") {
        await this.stopRecording();
        return true;
      }
      const formatted = formatAcceleratorFromEvent(e);
      if (formatted) {
        await this.commit(formatted);
        return true;
      }
      return false;
    },
  };
}
