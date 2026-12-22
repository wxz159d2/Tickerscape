<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import type { PeekCard } from "@tickerscape/contracts";
  import {
    changeColorTone,
    detectInitialLocale,
    formatMessage,
    formatPercent,
    localizeSymbol,
    resolveInitialLocale,
    trimDecimalZeros,
  } from "../lib/i18n.ts";
  import { getPeek } from "../lib/ipc.ts";
  import { loadColorChoice, resolveColors } from "../lib/market-colors.ts";

  const REFRESH_MS = 1_500;
  let card = $state<PeekCard | null>(null);
  let timer: ReturnType<typeof setInterval> | undefined;

  const locale = $derived(resolveInitialLocale(card?.locale, detectInitialLocale()).locale);
  const colors = $derived(resolveColors(loadColorChoice(), locale));
  const t = (key: string, values?: Record<string, string | number>) =>
    formatMessage(locale, key, values);

  $effect(() => {
    document.documentElement.lang = locale;
  });

  async function refresh(): Promise<void> {
    try {
      card = await getPeek();
    } catch {
      // The next refresh tries again; the card closes by itself anyway
    }
  }

  onMount(() => {
    void refresh();
    timer = setInterval(() => void refresh(), REFRESH_MS);
  });
  onDestroy(() => clearInterval(timer));
</script>

{#if card}
  <ul>
    {#each card.rows as row (row.asset)}
      <li>
        <span class="name">{localizeSymbol(locale, row.asset)}</span>
        {#if row.price !== null && row.changePct !== null}
          {#if row.closed || row.delayed}
            <small>{t(row.closed ? "peek.closed" : "settings.stealth.delayedBadge")}</small>
          {/if}
          <span class="price">{trimDecimalZeros(row.price)}</span>
          <span class={`change ${changeColorTone(row.changePct, colors)}`}>
            {formatPercent(locale, row.changePct)}
          </span>
        {:else}
          <small>{t("peek.waiting")}</small>
        {/if}
      </li>
    {:else}
      <li class="note">{t(card.source === "ambient" ? "peek.ambient" : "peek.empty")}</li>
    {/each}
    {#if card.more > 0}
      <li class="note">{t("peek.more", { count: card.more })}</li>
    {/if}
  </ul>
{/if}

<style>
  :global(body) {
    overflow: hidden;
    background: var(--bg-surface);
  }

  ul {
    margin: 0;
    padding: 10px 14px;
    list-style: none;
  }

  li {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 34px;
    font-size: 13px;
  }

  .name {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  small,
  .note {
    color: var(--text-muted);
    font-size: 11px;
  }

  .price,
  .change {
    font-variant-numeric: tabular-nums;
  }

  .change {
    min-width: 62px;
    text-align: right;
    font-weight: 600;
  }

  .up {
    color: var(--status-err);
  }

  .down {
    color: var(--status-ok);
  }
</style>
