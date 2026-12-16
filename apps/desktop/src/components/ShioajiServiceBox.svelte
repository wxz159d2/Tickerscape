<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import type {
    Locale,
    ShioajiDownloadProgress,
    ShioajiServiceState,
  } from "@tickerscape/contracts";
  import { formatMessage } from "../lib/i18n.ts";
  import {
    getShioajiService,
    installShioajiService,
    isTauriRuntime,
    listenShioajiDownload,
    removeShioajiService,
  } from "../lib/ipc.ts";
  import {
    createShioajiRefreshController,
    downloadProgressPct,
    formatDownloadSize,
    parseShioajiErrorCode,
    type ShioajiRefreshController,
  } from "../lib/shioaji.ts";

  interface Props {
    locale: Locale;
    refreshTick?: number;
    onInstalled?: () => void;
    onRemoved?: () => void;
  }

  let { locale, refreshTick = 0, onInstalled, onRemoved }: Props = $props();
  const t = (key: string, values?: Record<string, string | number>) =>
    formatMessage(locale, key, values);

  let service = $state<ShioajiServiceState | null>(null);
  let loading = $state(false);
  let confirmingInstall = $state(false);
  let installing = $state(false);
  let confirmingRemove = $state(false);
  let removing = $state(false);
  let progress = $state<ShioajiDownloadProgress | null>(null);
  let feedback = $state<{ ok: boolean; text: string } | null>(null);
  let unlistenDownload: (() => void) | null = null;
  let controller: ShioajiRefreshController | null = null;
  let destroyed = false;

  const pct = $derived(downloadProgressPct(progress));

  export async function refresh(): Promise<void> {
    if (!isTauriRuntime() || !controller) return;
    loading = true;
    try {
      await controller.refresh();
    } finally {
      if (!destroyed) loading = false;
    }
  }

  $effect(() => {
    // Re-fetch service status whenever parent completes key save/test/remove
    if (refreshTick > 0) {
      void refresh();
    }
  });

  function formatServiceError(err: unknown): string {
    const code = parseShioajiErrorCode(err);
    if (code) return t(`settings.shioaji.error.${code}`);
    return t("settings.shioaji.error.generic");
  }

  async function startInstall(): Promise<void> {
    if (!isTauriRuntime() || installing) return;
    confirmingInstall = false;
    installing = true;
    progress = { receivedBytes: 0, totalBytes: service?.downloadBytes ?? 0 };
    feedback = null;
    try {
      const next = await installShioajiService();
      if (!destroyed) {
        service = next;
        feedback = { ok: true, text: t("settings.shioaji.installedOk") };
        onInstalled?.();
      }
    } catch (err) {
      if (!destroyed) {
        feedback = { ok: false, text: formatServiceError(err) };
      }
    } finally {
      if (!destroyed) {
        installing = false;
        progress = null;
      }
    }
  }

  async function confirmRemove(): Promise<void> {
    if (!isTauriRuntime() || removing) return;
    confirmingRemove = false;
    removing = true;
    feedback = null;
    try {
      const next = await removeShioajiService();
      if (!destroyed) {
        service = next;
        feedback = { ok: true, text: t("settings.shioaji.removedOk") };
        onRemoved?.();
      }
    } catch (err) {
      if (!destroyed) {
        feedback = { ok: false, text: formatServiceError(err) };
      }
    } finally {
      if (!destroyed) removing = false;
    }
  }

  onMount(() => {
    if (!isTauriRuntime()) return;
    controller = createShioajiRefreshController(
      getShioajiService,
      (next) => {
        if (!destroyed) service = next;
      },
      1500,
    );
    void refresh();
    void listenShioajiDownload((p) => {
      if (!destroyed) progress = p;
    }).then((unlisten) => {
      if (destroyed) unlisten();
      else unlistenDownload = unlisten;
    });
  });

  onDestroy(() => {
    destroyed = true;
    controller?.dispose();
    controller = null;
    unlistenDownload?.();
    unlistenDownload = null;
  });
</script>

<section
  class="service-box"
  id="shioaji-service-box"
  tabindex="-1"
  aria-label={t("settings.shioaji.heading")}
>
  <div class="service-head">
    <strong>{t("settings.shioaji.heading")}</strong>
    {#if service}
      <div class="service-badges">
        {#if service.installed}
          <span class="badge installed">
            {t("settings.shioaji.installedBadge", { version: service.version ?? "—" })}
          </span>
          <span class={`badge phase-${service.phase}`}>
            {t(`settings.shioaji.phase.${service.phase}`)}
          </span>
        {:else if service.available}
          <span class="badge">{t("settings.shioaji.notInstalledBadge")}</span>
        {:else}
          <span class="badge warn">{t("settings.shioaji.unavailableBadge")}</span>
        {/if}
      </div>
    {/if}
  </div>

  {#if !isTauriRuntime()}
    <p class="hint">{t("settings.shioaji.browserNote")}</p>
  {:else if loading && !service}
    <p class="hint">{t("settings.shioaji.loading")}</p>
  {:else if service && !service.available}
    <p class="hint">{t("settings.shioaji.unavailable")}</p>
  {:else if service}
    {#if !service.installed}
      {#if installing}
        <div class="progress-wrap">
          <progress max="100" value={pct}></progress>
          <span class="hint">
            {t("settings.shioaji.downloading", {
              pct,
              received: formatDownloadSize(progress?.receivedBytes ?? 0),
              total: formatDownloadSize(progress?.totalBytes ?? service.downloadBytes),
            })}
          </span>
        </div>
      {:else if confirmingInstall}
        <div class="consent-box">
          <p class="consent-title">{t("settings.shioaji.consentTitle")}</p>
          <dl class="consent-meta">
            <div>
              <dt>{t("settings.shioaji.sourceLabel")}</dt>
              <dd><code>{service.downloadUrl ?? "—"}</code></dd>
            </div>
            <div>
              <dt>{t("settings.shioaji.sizeLabel")}</dt>
              <dd>{formatDownloadSize(service.downloadBytes)}</dd>
            </div>
          </dl>
          <div class="btn-row">
            <button type="button" class="btn-primary" onclick={() => void startInstall()}>
              {t("settings.shioaji.consentAgree")}
            </button>
            <button
              type="button"
              class="btn-ghost"
              onclick={() => {
                confirmingInstall = false;
              }}
            >
              {t("settings.wizard.cancel")}
            </button>
          </div>
        </div>
      {:else}
        <div class="btn-row">
          <button
            type="button"
            class="btn-primary"
            onclick={() => {
              confirmingInstall = true;
              feedback = null;
            }}
          >
            {t("settings.shioaji.installBtn")}
          </button>
        </div>
      {/if}
    {:else}
      <div class="btn-row">
        {#if confirmingRemove}
          <button
            type="button"
            class="btn-danger"
            disabled={removing}
            onclick={() => void confirmRemove()}
          >
            {t("settings.shioaji.confirmRemoveBtn")}
          </button>
          <button
            type="button"
            class="btn-ghost"
            disabled={removing}
            onclick={() => {
              confirmingRemove = false;
            }}
          >
            {t("settings.wizard.cancel")}
          </button>
        {:else}
          <button
            type="button"
            class="btn-ghost"
            disabled={removing}
            onclick={() => {
              confirmingRemove = true;
              feedback = null;
            }}
          >
            {t("settings.shioaji.removeBtn")}
          </button>
        {/if}
        <span class="hint">{t("settings.shioaji.removeKeepsKey")}</span>
      </div>
    {/if}

    {#if service.problem}
      <div class="problem-box" role="alert">
        <p>{t(`settings.shioaji.problem.${service.problem}`)}</p>
        {#if service.problem === "unreachable" && service.programPath}
          <p class="path-hint">
            <span>{t("settings.shioaji.programPathLabel")}</span>
            <code>{service.programPath}</code>
          </p>
        {/if}
      </div>
    {/if}

    {#if feedback}
      <p class="feedback" role="status" aria-live="polite" class:ok={feedback.ok} class:err={!feedback.ok}>
        {feedback.text}
      </p>
    {/if}
  {/if}
</section>

<style>
  .service-box {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-app);
  }
  .service-box:focus {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .service-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    font-size: 13px;
  }
  .service-badges {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
  }
  .badge {
    font-size: 11px;
    padding: 2px 7px;
    border-radius: 999px;
    border: 1px solid var(--border);
    color: var(--text-muted);
  }
  .badge.installed,
  .badge.phase-running {
    border-color: var(--status-ok);
    color: var(--status-ok);
  }
  .badge.phase-failed,
  .badge.warn {
    border-color: var(--status-warn);
    color: var(--status-warn);
  }
  .consent-box {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px;
    border: 1px solid var(--accent);
    border-radius: var(--radius-sm);
    background: var(--bg-surface);
  }
  .consent-title {
    margin: 0;
    font-size: 12px;
    font-weight: 600;
  }
  .consent-meta {
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 12px;
  }
  .consent-meta div {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    align-items: baseline;
  }
  .consent-meta dt {
    color: var(--text-muted);
    min-width: 68px;
  }
  .consent-meta dd {
    margin: 0;
    word-break: break-all;
  }
  .consent-meta code,
  .path-hint code {
    font-size: 11px;
    padding: 2px 5px;
    border-radius: 4px;
    background: var(--bg-app);
    border: 1px solid var(--border);
    word-break: break-all;
  }
  .progress-wrap {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  progress {
    width: 100%;
    height: 8px;
  }
  .btn-row {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .btn-primary {
    border: 0;
    border-radius: var(--radius-sm);
    background: var(--accent);
    color: var(--accent-ink);
    padding: 6px 12px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }
  .btn-danger {
    border: 0;
    border-radius: var(--radius-sm);
    background: #dc2626;
    color: #ffffff;
    padding: 6px 12px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }
  .btn-ghost {
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text);
    padding: 5px 10px;
    font-size: 12px;
    cursor: pointer;
  }
  .problem-box {
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--status-warn);
    background: color-mix(in srgb, var(--status-warn) 10%, transparent);
    font-size: 12px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .problem-box p {
    margin: 0;
  }
  .path-hint {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .hint,
  .feedback {
    margin: 0;
    font-size: 12px;
    color: var(--text-muted);
  }
  .feedback.ok {
    color: var(--status-ok);
  }
  .feedback.err {
    color: var(--status-err);
  }
</style>
