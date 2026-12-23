<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from "svelte";
  import type { Locale } from "@tickerscape/contracts";
  import { createHotkeyRecorder } from "../lib/hotkey.ts";
  import { formatMessage } from "../lib/i18n.ts";
  import { isTauriRuntime, setBossHotkeySuspended } from "../lib/ipc.ts";

  interface Props {
    locale: Locale;
    /** What the shortcut does, for the tooltip. */
    title: string;
    initial: string;
    load: () => Promise<{ accelerator: string | null; conflict: boolean }>;
    save: (accelerator: string) => Promise<void>;
  }

  let { locale, title, initial, load, save }: Props = $props();
  const t = (key: string, values?: Record<string, string | number>) =>
    formatMessage(locale, key, values);

  // The default never changes while mounted.
  const start = untrack(() => initial);
  let draft = $state(start);
  let active = $state(start);
  let recording = $state(false);
  let saving = $state(false);
  let feedback = $state<{ ok: boolean; text: string } | null>(null);
  let input = $state<HTMLInputElement | null>(null);
  let destroyed = false;

  const recorder = createHotkeyRecorder(start, {
    focusInput: async () => {
      await tick();
      input?.focus();
    },
    setSuspended: async (suspended) => {
      if (!isTauriRuntime()) return;
      try {
        await setBossHotkeySuspended(suspended);
      } catch {
        // Best-effort suspend while recording
      }
    },
    save: async (accelerator) => {
      if (isTauriRuntime()) await save(accelerator);
    },
    onStateChange: (next) => {
      if (destroyed) return;
      ({ recording, draft, active } = next);
      if (next.errorKey) feedback = { ok: false, text: t(next.errorKey) };
    },
  });

  function confirmSaved(): void {
    const shortcut = active.trim();
    feedback = {
      ok: true,
      text: shortcut
        ? t("settings.stealth.hotkeySaved", { shortcut })
        : t("settings.stealth.hotkeyDisabled"),
    };
  }

  async function commit(accelerator: string): Promise<void> {
    saving = true;
    feedback = null;
    try {
      if ((await recorder.commit(accelerator)) && !destroyed) confirmSaved();
    } finally {
      saving = false;
    }
  }

  function onkeydown(e: KeyboardEvent): void {
    void recorder.handleKeydown(e).then((handled) => {
      if (handled && !recording && !destroyed && feedback === null) confirmSaved();
    });
  }

  function toggleRecording(): void {
    feedback = null;
    void (recording ? recorder.stopRecording() : recorder.startRecording());
  }

  onMount(() => {
    if (!isTauriRuntime()) return;
    void load()
      .then((state) => {
        if (destroyed) return;
        recorder.syncActive(state.accelerator ?? "");
        if (state.conflict) {
          feedback = { ok: false, text: t("settings.stealth.hotkeyConflict") };
        }
      })
      .catch(() => {
        // Keep the default if the core has no answer
      });
  });

  onDestroy(() => {
    void recorder.stopRecording();
    destroyed = true;
  });
</script>

<div class="row">
  <label>
    <span>{t("settings.stealth.bossKeyLabel")}</span>
    <input
      bind:this={input}
      type="text"
      bind:value={draft}
      placeholder={t("settings.stealth.hotkeyPlaceholder")}
      {title}
      readonly={recording}
      oninput={() => recorder.setDraft(draft)}
      {onkeydown}
      onblur={() => void recorder.stopRecording()}
    />
  </label>
  <button type="button" disabled={saving} onclick={toggleRecording}>
    {recording ? t("settings.stealth.hotkeyRecording") : t("settings.stealth.hotkeyRecord")}
  </button>
  <button type="button" disabled={saving || recording} onclick={() => void commit(draft)}>
    {t("settings.stealth.hotkeyApply")}
  </button>
  <button type="button" disabled={saving || !draft} onclick={() => void commit("")}>
    {t("settings.stealth.hotkeyClear")}
  </button>
</div>

{#if feedback}
  <p class={feedback.ok ? "ok" : "bad"} role={feedback.ok ? "status" : "alert"} aria-live="polite">
    {feedback.text}
  </p>
{/if}

<style>
  .row,
  label {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }

  label {
    font-size: 0.84rem;
    color: var(--text-secondary);
  }

  input {
    padding: 0.45rem 0.65rem;
    border: 1px solid var(--border-subtle);
    border-radius: 8px;
    background: var(--bg-surface);
    color: var(--text-primary);
  }

  button {
    padding: 0.45rem 0.85rem;
    border: 1px solid var(--border-subtle);
    border-radius: 8px;
    background: var(--bg-elevated);
    font-size: 0.84rem;
    cursor: pointer;
  }

  button:hover:not(:disabled) {
    border-color: var(--accent);
  }

  button:disabled {
    opacity: 0.6;
    cursor: default;
  }

  p {
    margin: 0;
    font-size: 0.82rem;
  }

  .ok {
    color: var(--status-ok);
  }

  .bad {
    color: var(--status-err);
  }
</style>
