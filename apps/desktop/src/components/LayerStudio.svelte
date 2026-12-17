<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import {
    LAYER_PARAMS,
    LAYER_ROLES,
    type ImportReport,
    type LayerParam,
    type LayerRole,
    type Locale,
  } from "@tickerscape/contracts";
  import {
    buildLayerFileNames,
    generateLayerSplitPrompt,
    generateVariantPrompt,
    REPLAY_SCENARIOS,
    sampleReplay,
    type LayerPromptSlot,
  } from "@tickerscape/theme-sdk";
  import {
    createDemoLayerPack,
    DEFAULT_SCENE_PARAMS,
    renderLayeredScene,
    type RenderableLayerPack,
    type SceneParams,
  } from "@tickerscape/theme-layered-scene";
  import { formatLayerProblem, formatMessage } from "../lib/i18n.ts";
  import { applyLayerPack, inspectLayerPack, isTauriRuntime } from "../lib/ipc.ts";

  interface Props {
    locale: Locale;
  }

  let { locale }: Props = $props();

  const t = (key: string, values?: Record<string, string | number>) =>
    formatMessage(locale, key, values);

  type StudioTab = "prompt" | "import" | "preview";
  let activeTab = $state<StudioTab>("prompt");

  // --- Tab 1: Prompt generator ---
  const RESOLUTIONS = [
    { label: "3840 × 2160 (4K 16:9)", width: 3840, height: 2160 },
    { label: "2560 × 1440 (QHD 16:9)", width: 2560, height: 1440 },
    { label: "1920 × 1080 (FHD 16:9)", width: 1920, height: 1080 },
    { label: "5120 × 1440 (32:9 Ultrawide)", width: 5120, height: 1440 },
  ] as const;

  let resolutionIdx = $state(0);
  let slots = $state<LayerPromptSlot[]>([
    { role: "background" },
    { role: "far" },
    { role: "mid" },
    { role: "subject" },
    { role: "near" },
    { role: "fx" },
  ]);
  let styleNote = $state("");
  let variantTargetIdx = $state(0);
  let copiedSplit = $state(false);
  let copiedVariant = $state(false);

  const generatedFiles = $derived(buildLayerFileNames(slots));
  const splitPrompt = $derived.by(() => {
    const res = RESOLUTIONS[resolutionIdx] ?? RESOLUTIONS[0];
    return generateLayerSplitPrompt({
      width: res.width,
      height: res.height,
      slots,
      styleNote,
    });
  });
  const variantPrompt = $derived.by(() => {
    const file = generatedFiles[variantTargetIdx] ?? generatedFiles[0] ?? "00-background.png";
    return generateVariantPrompt(file);
  });

  function addSlot(): void {
    if (slots.length >= 8) return;
    slots = [...slots, { role: "mid" }];
  }

  function removeSlot(index: number): void {
    if (slots.length <= 2) return;
    slots = slots.filter((_, i) => i !== index);
    if (variantTargetIdx >= slots.length) {
      variantTargetIdx = 0;
    }
  }

  async function copyText(text: string, which: "split" | "variant"): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Fallback when clipboard permission is unavailable
    }
    if (which === "split") {
      copiedSplit = true;
      setTimeout(() => (copiedSplit = false), 1500);
    } else {
      copiedVariant = true;
      setTimeout(() => (copiedVariant = false), 1500);
    }
  }

  // --- Tab 2: Import & Inspect ---
  let folderPath = $state("");
  let inspecting = $state(false);
  let applying = $state(false);
  let inspectError = $state("");
  let applySuccess = $state(false);
  let report = $state<ImportReport | null>(null);

  async function runInspect(): Promise<void> {
    if (!folderPath.trim()) return;
    inspecting = true;
    inspectError = "";
    applySuccess = false;
    try {
      report = await inspectLayerPack(folderPath.trim());
    } catch (err) {
      inspectError = err instanceof Error ? err.message : String(err);
    } finally {
      inspecting = false;
    }
  }

  async function runApplyToWallpaper(): Promise<void> {
    if (!folderPath.trim()) return;
    applying = true;
    inspectError = "";
    applySuccess = false;
    try {
      const result = await applyLayerPack(folderPath.trim());
      report = result;
      if (result.problems.length === 0) {
        applySuccess = true;
      }
    } catch (err) {
      inspectError = err instanceof Error ? err.message : String(err);
    } finally {
      applying = false;
    }
  }

  // --- Tab 3: Live layered-scene Preview ---
  let canvasEl = $state<HTMLCanvasElement | null>(null);
  let demoPack = $state<RenderableLayerPack | null>(null);
  let params = $state<SceneParams>({ ...DEFAULT_SCENE_PARAMS });
  let scenario = $state<"manual" | "rally-day" | "crash-day" | "sideways-day">("manual");
  let frozen = $state(false);
  let pointer = $state({ x: 0, y: 0 });

  let rafId = 0;
  let startMs = 0;

  function loadDemoAndPreview(): void {
    if (!demoPack) {
      demoPack = createDemoLayerPack(960, 540);
    }
    report = { pack: demoPack.pack, problems: [] };
    activeTab = "preview";
  }

  function handlePointerMove(event: PointerEvent): void {
    const el = canvasEl;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const nx = ((event.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    const ny = ((event.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1;
    pointer = {
      x: Math.max(-1, Math.min(1, nx)),
      y: Math.max(-1, Math.min(1, ny)),
    };
  }

  function handlePointerLeave(): void {
    pointer = { x: 0, y: 0 };
  }

  function updateLayerDepth(index: number, depth: number): void {
    if (!demoPack) return;
    const target = demoPack.pack.layers[index];
    if (!target) return;
    target.depth = depth;
  }

  function renderLoop(nowMs: number): void {
    rafId = window.requestAnimationFrame(renderLoop);
    if (activeTab !== "preview" || !canvasEl || !demoPack) return;
    const ctx = canvasEl.getContext("2d");
    if (!ctx) return;

    if (startMs === 0) startMs = nowMs;
    const elapsedSec = (nowMs - startMs) / 1000;

    let activeParams: SceneParams = params;
    if (scenario !== "manual") {
      const sc = REPLAY_SCENARIOS[scenario];
      const progress = ((nowMs - startMs) % sc.durationMs) / sc.durationMs;
      const sample = sampleReplay(sc, progress);
      activeParams = {
        mood: sample.params.mood ?? params.mood,
        energy: sample.params.energy ?? params.energy,
        wind: sample.params.wind ?? params.wind,
        light: sample.params.light ?? params.light,
        weather: sample.params.weather ?? params.weather,
        calm: sample.params.calm ?? params.calm,
      };
    }

    renderLayeredScene(ctx, demoPack, activeParams, elapsedSec, pointer, frozen);
  }

  onMount(() => {
    demoPack = createDemoLayerPack(960, 540);
    rafId = window.requestAnimationFrame(renderLoop);
  });

  onDestroy(() => {
    if (rafId) {
      window.cancelAnimationFrame(rafId);
    }
  });
</script>

<section class="studio">
  <div class="tabs" role="tablist" aria-label={t("layerStudio.title")}>
    <button
      type="button"
      role="tab"
      aria-selected={activeTab === "prompt"}
      class:active={activeTab === "prompt"}
      onclick={() => (activeTab = "prompt")}
    >
      {t("layerStudio.tab.prompt")}
    </button>
    <button
      type="button"
      role="tab"
      aria-selected={activeTab === "import"}
      class:active={activeTab === "import"}
      onclick={() => (activeTab = "import")}
    >
      {t("layerStudio.tab.import")}
    </button>
    <button
      type="button"
      role="tab"
      aria-selected={activeTab === "preview"}
      class:active={activeTab === "preview"}
      onclick={() => (activeTab = "preview")}
    >
      {t("layerStudio.tab.preview")}
    </button>
  </div>

  {#if activeTab === "prompt"}
    <div class="panel">
      <div class="grid-two">
        <label class="field">
          <span>{t("layerStudio.prompt.canvas")}</span>
          <select bind:value={resolutionIdx}>
            {#each RESOLUTIONS as res, i (res.label)}
              <option value={i}>{res.label}</option>
            {/each}
          </select>
        </label>

        <label class="field">
          <span>{t("layerStudio.prompt.styleNote")}</span>
          <input
            type="text"
            bind:value={styleNote}
            placeholder={t("layerStudio.prompt.styleNotePlaceholder")}
          />
        </label>
      </div>

      <div class="section-head">
        <h4>{t("layerStudio.prompt.layers")}</h4>
        <button type="button" class="btn-secondary" disabled={slots.length >= 8} onclick={addSlot}>
          + {t("layerStudio.prompt.addLayer")}
        </button>
      </div>

      <div class="slot-list">
        {#each slots as slot, i (i)}
          <div class="slot-row">
            <code class="file-chip">{generatedFiles[i]}</code>
            <select
              aria-label={`Layer ${i + 1}`}
              value={slot.role}
              onchange={(e) => {
                const next = [...slots];
                const existing = next[i];
                if (existing) {
                  next[i] = { ...existing, role: e.currentTarget.value as LayerRole };
                  slots = next;
                }
              }}
            >
              {#each LAYER_ROLES as role (role)}
                <option value={role}>{t(`layerStudio.role.${role}`)}</option>
              {/each}
            </select>
            <button
              type="button"
              class="btn-ghost"
              disabled={slots.length <= 2}
              onclick={() => removeSlot(i)}
            >
              {t("layerStudio.prompt.removeLayer")}
            </button>
          </div>
        {/each}
      </div>

      <div class="prompt-block">
        <div class="section-head">
          <label for="split-prompt-box">{t("layerStudio.prompt.outputLabel")}</label>
          <button
            type="button"
            class="btn-primary"
            onclick={() => void copyText(splitPrompt, "split")}
          >
            {copiedSplit ? t("layerStudio.prompt.copied") : t("layerStudio.prompt.copy")}
          </button>
        </div>
        <textarea id="split-prompt-box" readonly rows="9" value={splitPrompt}></textarea>
      </div>

      <div class="prompt-block">
        <div class="section-head">
          <label for="variant-prompt-box">{t("layerStudio.prompt.variantLabel")}</label>
          <div class="inline-controls">
            <select
              aria-label={t("layerStudio.prompt.variantTarget")}
              bind:value={variantTargetIdx}
            >
              {#each generatedFiles as file, i (file)}
                <option value={i}>{file.replace(/\.png$/i, "")}</option>
              {/each}
            </select>
            <button
              type="button"
              class="btn-secondary"
              onclick={() => void copyText(variantPrompt, "variant")}
            >
              {copiedVariant ? t("layerStudio.prompt.copied") : t("layerStudio.prompt.copy")}
            </button>
          </div>
        </div>
        <textarea id="variant-prompt-box" readonly rows="5" value={variantPrompt}></textarea>
      </div>
    </div>
  {:else if activeTab === "import"}
    <div class="panel">
      {#if !isTauriRuntime()}
        <p class="banner warn">{t("layerStudio.import.browserHint")}</p>
      {/if}

      <div class="import-row">
        <label class="field grow">
          <span>{t("layerStudio.import.dirLabel")}</span>
          <input
            type="text"
            bind:value={folderPath}
            placeholder={t("layerStudio.import.dirPlaceholder")}
          />
        </label>
        <button
          type="button"
          class="btn-primary"
          disabled={!isTauriRuntime() || inspecting || !folderPath.trim()}
          onclick={() => void runInspect()}
        >
          {inspecting ? t("layerStudio.import.inspecting") : t("layerStudio.import.inspect")}
        </button>
      </div>

      <div class="demo-row">
        <button type="button" class="btn-secondary" onclick={loadDemoAndPreview}>
          {t("layerStudio.import.loadDemo")}
        </button>
      </div>

      {#if inspectError}
        <p class="banner err">{inspectError}</p>
      {/if}

      {#if report}
        {#if report.problems.length === 0}
          <p class="banner ok">
            {t("layerStudio.import.valid", {
              count: report.pack.layers.length,
              width: report.pack.canvas.width,
              height: report.pack.canvas.height,
            })}
          </p>
          <div class="demo-row">
            <button
              type="button"
              class="btn-primary"
              disabled={!isTauriRuntime() || applying || !folderPath.trim()}
              onclick={() => void runApplyToWallpaper()}
            >
              {applying
                ? t("layerStudio.import.applying")
                : t("layerStudio.import.applyToWallpaper")}
            </button>
          </div>
          {#if applySuccess}
            <p class="banner ok" role="status" aria-live="polite">
              {t("layerStudio.import.applied")}
            </p>
          {/if}
        {:else}
          <p class="banner err">
            {t("layerStudio.import.hasProblems", { count: report.problems.length })}
          </p>
          <ul class="problem-list">
            {#each report.problems as problem, idx (idx)}
              <li>
                <code>{problem.code}</code> — {formatLayerProblem(locale, problem)}
              </li>
            {/each}
          </ul>
        {/if}
      {/if}
    </div>
  {:else}
    <div class="panel">
      <div class="canvas-wrap">
        <canvas
          bind:this={canvasEl}
          width="960"
          height="540"
          onpointermove={handlePointerMove}
          onpointerleave={handlePointerLeave}
        ></canvas>
      </div>

      <div class="preview-toolbar">
        <label class="field">
          <span>{t("layerStudio.preview.scenario")}</span>
          <select bind:value={scenario} onchange={() => (startMs = 0)}>
            <option value="manual">{t("layerStudio.preview.scenario.manual")}</option>
            <option value="rally-day">{t("layerStudio.preview.scenario.rally")}</option>
            <option value="crash-day">{t("layerStudio.preview.scenario.crash")}</option>
            <option value="sideways-day">{t("layerStudio.preview.scenario.sideways")}</option>
          </select>
        </label>

        <label class="checkbox-field">
          <input type="checkbox" bind:checked={frozen} />
          <span>{t("layerStudio.preview.freeze")}</span>
        </label>
      </div>

      <div class="sliders-grid">
        {#each LAYER_PARAMS as param (param)}
          <label class="slider-field">
            <div class="slider-label">
              <span>{t(`layerStudio.preview.param.${param}`)}</span>
              <code>{params[param].toFixed(2)}</code>
            </div>
            <input
              type="range"
              min="0"
              max="1"
              step="0.01"
              disabled={scenario !== "manual" || frozen}
              value={params[param]}
              oninput={(e) => {
                params = { ...params, [param as LayerParam]: Number(e.currentTarget.value) };
              }}
            />
          </label>
        {/each}
      </div>

      {#if demoPack}
        <h4 class="layers-heading">{t("layerStudio.preview.layersHeading")}</h4>
        <div class="layer-depth-list">
          {#each demoPack.pack.layers as layer, idx (layer.id)}
            <div class="layer-depth-row">
              <code>{layer.id}</code>
              <span class="role-badge">{layer.role}</span>
              <input
                type="range"
                min="0"
                max="1"
                step="0.05"
                aria-label={`${layer.id} depth`}
                value={layer.depth}
                oninput={(e) => updateLayerDepth(idx, Number(e.currentTarget.value))}
              />
              <code>{layer.depth.toFixed(2)}</code>
            </div>
          {/each}
        </div>
      {/if}
    </div>
  {/if}
</section>

<style>
  .studio {
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }

  .tabs {
    display: flex;
    gap: 0.4rem;
    border-bottom: 1px solid var(--border-subtle);
    padding-bottom: 0.5rem;
  }

  .tabs button {
    border: 1px solid transparent;
    background: transparent;
    color: var(--text-secondary);
    padding: 0.45rem 0.9rem;
    border-radius: 8px;
    cursor: pointer;
    font-weight: 500;
  }

  .tabs button.active {
    background: var(--accent-soft);
    color: var(--accent);
    border-color: var(--accent);
    font-weight: 600;
  }

  .panel {
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    border-radius: 12px;
    padding: 1.25rem;
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }

  .grid-two {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
    gap: 0.9rem;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    font-size: 0.84rem;
    color: var(--text-secondary);
  }

  .field.grow {
    flex: 1;
  }

  .field select,
  .field input[type="text"] {
    padding: 0.48rem 0.65rem;
    border-radius: 8px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-elevated);
    color: var(--text-primary);
  }

  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
  }

  .section-head h4,
  .layers-heading {
    margin: 0;
    font-size: 0.92rem;
  }

  .inline-controls {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }

  .inline-controls select {
    padding: 0.35rem 0.55rem;
    border-radius: 8px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-elevated);
  }

  .slot-list {
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
  }

  .slot-row {
    display: grid;
    grid-template-columns: 160px 1fr auto;
    align-items: center;
    gap: 0.6rem;
  }

  .slot-row select {
    padding: 0.4rem 0.6rem;
    border-radius: 8px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-elevated);
  }

  .file-chip {
    font-size: 0.8rem;
    padding: 0.25rem 0.5rem;
    border-radius: 6px;
    background: var(--bg-elevated);
    border: 1px solid var(--border-subtle);
  }

  .prompt-block {
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
  }

  textarea {
    width: 100%;
    padding: 0.75rem;
    border-radius: 8px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-elevated);
    color: var(--text-primary);
    font-family: var(--font-mono);
    font-size: 0.8rem;
    line-height: 1.45;
    resize: vertical;
  }

  .btn-primary {
    padding: 0.45rem 0.95rem;
    border-radius: 8px;
    border: 0;
    background: var(--accent);
    color: var(--accent-fg);
    font-weight: 600;
    cursor: pointer;
  }

  .btn-primary:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .btn-secondary {
    padding: 0.4rem 0.85rem;
    border-radius: 8px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-elevated);
    cursor: pointer;
    font-size: 0.84rem;
  }

  .btn-ghost {
    padding: 0.35rem 0.6rem;
    border-radius: 6px;
    border: 1px solid var(--border-subtle);
    background: transparent;
    color: var(--text-muted);
    cursor: pointer;
    font-size: 0.8rem;
  }

  .import-row {
    display: flex;
    align-items: flex-end;
    gap: 0.75rem;
  }

  .demo-row {
    display: flex;
  }

  .banner {
    margin: 0;
    padding: 0.65rem 0.85rem;
    border-radius: 8px;
    font-size: 0.86rem;
    border: 1px solid var(--border-subtle);
    background: var(--bg-elevated);
  }

  .banner.ok {
    border-color: var(--status-ok);
  }

  .banner.warn {
    border-color: var(--status-warn);
  }

  .banner.err {
    border-color: var(--status-err);
  }

  .problem-list {
    margin: 0;
    padding-left: 1.25rem;
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }

  .canvas-wrap {
    width: 100%;
    aspect-ratio: 16 / 9;
    border-radius: 10px;
    overflow: hidden;
    border: 1px solid var(--border-subtle);
    background: #0b1116;
  }

  canvas {
    width: 100%;
    height: 100%;
    display: block;
    cursor: crosshair;
  }

  .preview-toolbar {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 1rem;
  }

  .checkbox-field {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    font-size: 0.88rem;
    cursor: pointer;
  }

  .sliders-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
    gap: 0.85rem;
  }

  .slider-field {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    font-size: 0.82rem;
  }

  .slider-label {
    display: flex;
    justify-content: space-between;
    color: var(--text-secondary);
  }

  .layer-depth-list {
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
  }

  .layer-depth-row {
    display: grid;
    grid-template-columns: 140px 90px 1fr 48px;
    align-items: center;
    gap: 0.6rem;
    font-size: 0.82rem;
  }

  .role-badge {
    font-size: 0.76rem;
    padding: 0.15rem 0.45rem;
    border-radius: 999px;
    background: var(--bg-elevated);
    color: var(--text-secondary);
    text-align: center;
  }
</style>
