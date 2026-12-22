// Dev-only Motion Inspector (W08h Step 0). Not included in production dist/.
import type { SessionState } from "@tickerscape/contracts";
import {
  DEFAULT_AQUARIUM_PARAMS,
  preloadAquarium,
  renderAquarium,
} from "@tickerscape/theme-aquarium";
import {
  DEFAULT_CITY_PARAMS,
  preloadCityNight,
  renderCityNight,
} from "@tickerscape/theme-city-night";
import { DEFAULT_INK_PARAMS, renderInkFlow } from "@tickerscape/theme-ink-flow";
import {
  DEFAULT_LEEK_PARAMS,
  preloadLeekField,
  renderLeekField,
} from "@tickerscape/theme-leek-field";
import {
  DEFAULT_STARRY_LAKE_PARAMS,
  preloadStarryLake,
  renderStarryLake,
} from "@tickerscape/theme-starry-lake";
import { deepReef } from "@tickerscape/theme-deep-reef";
import { duskField } from "@tickerscape/theme-dusk-field";
import { glowPond } from "@tickerscape/theme-glow-pond";
import { traveller } from "@tickerscape/theme-traveller";
import { SURGE_SECONDS, takeGpuFrameMs, type LivingTheme } from "@tickerscape/theme-sdk/webgl";
import { computeGridMotionDiff, type MotionDiffReport } from "@tickerscape/theme-sdk";

type PresetId = "crash" | "flat" | "rally" | "closed";
type AspectId = "16:9" | "16:10" | "21:9" | "32:9" | "9:16";

interface InspectorTheme {
  id: string;
  /** The param that follows the market's volume. */
  volumeParam: string;
  eventSeconds: number;
  preload?: () => Promise<void>;
  presetParams: Record<PresetId, Record<string, number>>;
  draw: (
    ctx: CanvasRenderingContext2D,
    state: {
      params: Record<string, number>;
      timeSec: number;
      session: SessionState;
      frozen: boolean;
      pulse: number;
      surge: number;
    },
  ) => void;
}

const ASPECTS: Record<AspectId, [number, number]> = {
  "16:9": [1280, 720],
  "16:10": [1280, 800],
  "21:9": [1260, 540],
  "32:9": [1280, 360],
  "9:16": [450, 800],
};

/** Living picture themes list their params in one order: mood, motion, amount, haze, volume. */
function living<P extends { [K in keyof P]: number }>(theme: LivingTheme<P>): InspectorTheme {
  const names = Object.keys(theme.defaults);
  const preset = (...values: number[]) =>
    Object.fromEntries(names.map((name, i) => [name, values[i]!]));
  return {
    id: theme.id,
    volumeParam: names[4]!,
    eventSeconds: theme.eventSeconds,
    preload: theme.preload,
    presetParams: {
      crash: preset(0.06, 0.85, 0.15, 0.85, 0.5),
      flat: { ...theme.defaults },
      rally: preset(0.95, 0.45, 0.95, 0.1, 0.5),
      closed: preset(0.5, 0.2, 0.5, 0.35, 0.5),
    },
    draw: (ctx, { params, ...rest }) =>
      theme.render(ctx, { ...rest, params: params as Record<string, number> }),
  };
}

const THEMES: InspectorTheme[] = [
  living(glowPond),
  living(traveller),
  living(duskField),
  living(deepReef),
  {
    id: "starry-lake",
    volumeParam: "meteors",
    eventSeconds: 5.5,
    preload: preloadStarryLake,
    presetParams: {
      crash: { clarity: 0.12, waves: 0.88, starlight: 0.22, mist: 0.88 },
      flat: { ...DEFAULT_STARRY_LAKE_PARAMS },
      rally: { clarity: 0.94, waves: 0.45, starlight: 0.95, mist: 0.1 },
      closed: { clarity: 0.52, waves: 0.28, starlight: 0.56, mist: 0.28 },
    },
    draw: (ctx, { params, pulse, ...rest }) =>
      renderStarryLake(ctx, {
        ...rest,
        params: { ...DEFAULT_STARRY_LAKE_PARAMS, ...params },
        meteorShowerPulse: pulse,
      }),
  },
  {
    id: "city-night",
    volumeParam: "rain",
    eventSeconds: 6,
    preload: preloadCityNight,
    presetParams: {
      crash: { lights: 0.12, traffic: 0.85, skyGlow: 0.1, fog: 0.85 },
      flat: { ...DEFAULT_CITY_PARAMS },
      rally: { lights: 0.92, traffic: 0.72, skyGlow: 0.92, fog: 0.12 },
      closed: { lights: 0.35, traffic: 0.25, skyGlow: 0.45, fog: 0.35 },
    },
    draw: (ctx, { params, pulse, surge, ...rest }) =>
      renderCityNight(ctx, {
        ...rest,
        params: { ...DEFAULT_CITY_PARAMS, ...params },
        fireworksPulse: pulse,
        surgePulse: surge,
      }),
  },
  {
    id: "aquarium",
    volumeParam: "school",
    eventSeconds: 1.4,
    preload: preloadAquarium,
    presetParams: {
      crash: { activity: 0.82, buoyancy: 0.14, clarity: 0.2, bubbles: 0.18 },
      flat: { ...DEFAULT_AQUARIUM_PARAMS },
      rally: { activity: 0.78, buoyancy: 0.9, clarity: 0.92, bubbles: 0.88 },
      closed: { activity: 0.32, buoyancy: 0.5, clarity: 0.6, bubbles: 0.35 },
    },
    draw: (ctx, { params, pulse, surge, ...rest }) =>
      renderAquarium(ctx, {
        ...rest,
        params: { ...DEFAULT_AQUARIUM_PARAMS, ...params },
        feedPulse: pulse,
        surgePulse: surge,
      }),
  },
  {
    id: "leek-field",
    volumeParam: "insects",
    eventSeconds: 1.4,
    preload: preloadLeekField,
    presetParams: {
      crash: { growth: 0.1, wind: 0.88, sunlight: 0.15, rain: 0.9 },
      flat: { ...DEFAULT_LEEK_PARAMS },
      rally: { growth: 0.94, wind: 0.42, sunlight: 0.95, rain: 0.05 },
      closed: { growth: 0.5, wind: 0.22, sunlight: 0.5, rain: 0.15 },
    },
    draw: (ctx, { params, pulse, surge, ...rest }) =>
      renderLeekField(ctx, {
        ...rest,
        params: { ...DEFAULT_LEEK_PARAMS, ...params },
        cutPulse: pulse,
        surgePulse: surge,
      }),
  },
  {
    id: "ink-flow",
    volumeParam: "drops",
    eventSeconds: 2,
    presetParams: {
      crash: { flow: 0.85, warmth: 0.1, streams: 0.25, glow: 0.15 },
      flat: { ...DEFAULT_INK_PARAMS },
      rally: { flow: 0.75, warmth: 0.92, streams: 0.9, glow: 0.9 },
      closed: { flow: 0.3, warmth: 0.5, streams: 0.45, glow: 0.4 },
    },
    draw: (ctx, { params, pulse, surge, ...rest }) =>
      renderInkFlow(ctx, {
        ...rest,
        params: { ...DEFAULT_INK_PARAMS, ...params },
        bloomPulse: pulse,
        surgePulse: surge,
      }),
  },
];

const themeSelect = document.getElementById("theme-select") as HTMLSelectElement;
const aspectSelect = document.getElementById("aspect-select") as HTMLSelectElement;
const presetSelect = document.getElementById("preset-select") as HTMLSelectElement;
const eventBtn = document.getElementById("event-btn") as HTMLButtonElement;
const volumeInput = document.getElementById("volume-input") as HTMLInputElement;
const surgeBtn = document.getElementById("surge-btn") as HTMLButtonElement;
const freezeBtn = document.getElementById("freeze-btn") as HTMLButtonElement;
const measureBtn = document.getElementById("measure-btn") as HTMLButtonElement;
const freezeTestBtn = document.getElementById("freeze-test-btn") as HTMLButtonElement;
const recordBtn = document.getElementById("record-btn") as HTMLButtonElement;
const overlayToggle = document.getElementById("overlay-toggle") as HTMLInputElement;
const canvas = document.getElementById("scene-canvas") as HTMLCanvasElement;
const overlay = document.getElementById("grid-overlay") as HTMLCanvasElement;
const metricsOut = document.getElementById("metrics-out") as HTMLPreElement;

const ctx = canvas.getContext("2d", { alpha: false, willReadFrequently: true })!;
const overlayCtx = overlay.getContext("2d")!;

function detectGpuRenderer(): string {
  try {
    const tmp = document.createElement("canvas");
    const gl = tmp.getContext("webgl2");
    if (!gl) return "WebGL2 unavailable";
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = ext
      ? (gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) as string)
      : (gl.getParameter(gl.RENDERER) as string);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return renderer || "unknown";
  } catch {
    return "unknown";
  }
}

const gpuRenderer = detectGpuRenderer();

for (const th of THEMES) {
  const opt = document.createElement("option");
  opt.value = th.id;
  opt.textContent = th.id;
  themeSelect.append(opt);
}

let activeTheme = THEMES[0]!;
let activePreset: PresetId = "flat";
let frozen = false;
let pulse = 0;
let surge = 0;
let volume = 0.5;
let timeSec = 0;
let lastTs = performance.now();
let lastDiff: MotionDiffReport | null = null;
const frameTimesMs: number[] = [];

function applyAspect(aspect: AspectId): void {
  const [w, h] = ASPECTS[aspect];
  canvas.width = w;
  canvas.height = h;
  overlay.width = w;
  overlay.height = h;
  drawOverlay();
}

async function selectTheme(id: string): Promise<void> {
  const found = THEMES.find((t) => t.id === id) ?? THEMES[0]!;
  activeTheme = found;
  themeSelect.value = found.id;
  await found.preload?.();
  lastDiff = null;
  drawOverlay();
}

function setPreset(preset: PresetId): void {
  activePreset = preset;
  presetSelect.value = preset;
}

function setFrozen(next: boolean): void {
  frozen = next;
  if (frozen) pulse = surge = 0;
  freezeBtn.textContent = `Freeze: ${frozen ? "ON" : "OFF"}`;
  freezeBtn.classList.toggle("active", frozen);
}

function drawOverlay(): void {
  overlayCtx.clearRect(0, 0, overlay.width, overlay.height);
  if (!overlayToggle.checked || !lastDiff) return;
  const cw = overlay.width / lastDiff.cols;
  const ch = overlay.height / lastDiff.rows;
  for (let r = 0; r < lastDiff.rows; r += 1) {
    for (let c = 0; c < lastDiff.cols; c += 1) {
      const delta = lastDiff.cellDeltas[r * lastDiff.cols + c] ?? 0;
      const alpha = Math.min(0.45, delta / 18);
      if (delta >= 0.5) {
        overlayCtx.fillStyle = `rgba(64, 210, 140, ${alpha.toFixed(3)})`;
        overlayCtx.fillRect(c * cw, r * ch, cw, ch);
      }
      overlayCtx.strokeStyle = "rgba(255,255,255,0.14)";
      overlayCtx.strokeRect(c * cw, r * ch, cw, ch);
    }
  }
}

function computeFrameStats(samples: number[]): { avgMs: number; p95Ms: number } {
  if (samples.length === 0) return { avgMs: 0, p95Ms: 0 };
  const sorted = [...samples].sort((a, b) => a - b);
  const avgMs = samples.reduce((a, b) => a + b, 0) / samples.length;
  const p95Ms = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
  return { avgMs, p95Ms };
}

async function measure2s(): Promise<
  MotionDiffReport & { avgFrameMs: number; p95FrameMs: number; theme: string; preset: PresetId }
> {
  frameTimesMs.length = 0;
  const frameA = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  await new Promise((r) => setTimeout(r, 2000));
  const frameB = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const report = computeGridMotionDiff(frameA, frameB, canvas.width, canvas.height);
  const { avgMs, p95Ms } = computeFrameStats(frameTimesMs);
  lastDiff = report;
  drawOverlay();
  const result = {
    ...report,
    avgFrameMs: Number(avgMs.toFixed(2)),
    p95FrameMs: Number(p95Ms.toFixed(2)),
    theme: activeTheme.id,
    preset: activePreset,
  };
  metricsOut.textContent = JSON.stringify(
    {
      theme: result.theme,
      preset: result.preset,
      resolution: `${canvas.width}x${canvas.height}`,
      gpu: gpuRenderer,
      changedCells: `${result.changedCells}/${result.totalCells}`,
      changedCellRatio: Number(result.changedCellRatio.toFixed(4)),
      meanDelta: Number(result.meanDelta.toFixed(3)),
      maxCellDelta: Number(result.maxCellDelta.toFixed(3)),
      avgFrameMs: result.avgFrameMs,
      p95FrameMs: result.p95FrameMs,
    },
    null,
    2,
  );
  return result;
}

async function runFreezeTest(): Promise<{
  passed: boolean;
  changedCells: number;
  meanDelta: number;
}> {
  setFrozen(true);
  await new Promise((r) => setTimeout(r, 150));
  const frameA = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  await new Promise((r) => setTimeout(r, 2000));
  const frameB = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const report = computeGridMotionDiff(frameA, frameB, canvas.width, canvas.height);
  lastDiff = report;
  drawOverlay();
  const passed = report.changedCells === 0 && report.meanDelta === 0;
  metricsOut.textContent = JSON.stringify(
    {
      test: "freeze_150ms_then_2s",
      theme: activeTheme.id,
      passed,
      changedCells: report.changedCells,
      meanDelta: report.meanDelta,
    },
    null,
    2,
  );
  return { passed, changedCells: report.changedCells, meanDelta: report.meanDelta };
}

async function record20s(): Promise<void> {
  if (typeof MediaRecorder === "undefined") {
    metricsOut.textContent = "MediaRecorder is not supported in this browser.";
    return;
  }
  recordBtn.disabled = true;
  recordBtn.textContent = "Recording 20s…";
  setFrozen(false);
  const stream = canvas.captureStream(24);
  const mime = MediaRecorder.isTypeSupported("video/webm;codecs=vp9")
    ? "video/webm;codecs=vp9"
    : "video/webm";
  const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 3_500_000 });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data.size > 0) chunks.push(ev.data);
  };
  const done = new Promise<void>((resolve) => {
    recorder.onstop = () => resolve();
  });
  recorder.start(500);
  // Showcase sequence over 20.5s: flat (5s) -> rally + event (6s) -> crash (5s) -> closed (4.5s)
  setPreset("flat");
  await new Promise((r) => setTimeout(r, 5000));
  setPreset("rally");
  await new Promise((r) => setTimeout(r, 1000));
  pulse = 1;
  await new Promise((r) => setTimeout(r, 5000));
  setPreset("crash");
  await new Promise((r) => setTimeout(r, 5000));
  setPreset("closed");
  await new Promise((r) => setTimeout(r, 4500));
  recorder.stop();
  await done;

  const blob = new Blob(chunks, { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${activeTheme.id}-20s.webm`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  recordBtn.disabled = false;
  recordBtn.textContent = "Record 20s WebM";
  metricsOut.textContent = JSON.stringify(
    {
      recorded: `${activeTheme.id}-20s.webm`,
      durationSec: 20.5,
      bytes: blob.size,
      mime,
    },
    null,
    2,
  );
}

function draw(dt: number): void {
  if (!frozen) {
    timeSec += dt;
    pulse = Math.max(0, pulse - dt / activeTheme.eventSeconds);
    surge = Math.max(0, surge - dt / SURGE_SECONDS);
  }
  const session: SessionState = activePreset === "closed" ? "closed" : "open";
  const params = {
    ...activeTheme.presetParams[activePreset],
    [activeTheme.volumeParam]: volume,
  };

  const t0 = performance.now();
  activeTheme.draw(ctx, { params, timeSec, session, frozen, pulse, surge });
  const elapsed = performance.now() - t0;
  frameTimesMs.push(elapsed);
  if (frameTimesMs.length > 180) frameTimesMs.shift();
}

function tick(now: number): void {
  const dt = Math.min(0.1, Math.max(0, (now - lastTs) / 1000));
  lastTs = now;
  draw(dt);
  requestAnimationFrame(tick);
}

/** Median GPU milliseconds per frame over `seconds`, as the browser reports them. */
async function measureGpu(seconds = 4): Promise<{ medianMs: number; samples: number }> {
  const samples: number[] = [];
  const until = performance.now() + seconds * 1000;
  while (performance.now() < until) {
    await new Promise((r) => requestAnimationFrame(r));
    const ms = takeGpuFrameMs(canvas);
    if (ms !== null) samples.push(ms);
  }
  samples.sort((a, b) => a - b);
  const medianMs = Number((samples[samples.length >> 1] ?? 0).toFixed(2));
  return { medianMs, samples: samples.length };
}

themeSelect.addEventListener("change", () => void selectTheme(themeSelect.value));
aspectSelect.addEventListener("change", () => applyAspect(aspectSelect.value as AspectId));
presetSelect.addEventListener("change", () => setPreset(presetSelect.value as PresetId));
volumeInput.addEventListener("input", () => (volume = Number(volumeInput.value)));
surgeBtn.addEventListener("click", () => {
  if (!frozen) surge = 1;
});
eventBtn.addEventListener("click", () => {
  if (!frozen) pulse = 1;
});
freezeBtn.addEventListener("click", () => setFrozen(!frozen));
measureBtn.addEventListener("click", () => void measure2s());
freezeTestBtn.addEventListener("click", () => void runFreezeTest());
recordBtn.addEventListener("click", () => void record20s());
overlayToggle.addEventListener("change", drawOverlay);

declare global {
  interface Window {
    __MOTION_INSPECTOR__?: {
      selectTheme: (id: string) => Promise<void>;
      setPreset: (preset: PresetId) => void;
      applyAspect: (aspect: AspectId) => void;
      setFrozen: (on: boolean) => void;
      triggerEvent: () => void;
      setVolume: (value: number) => void;
      triggerSurge: () => void;
      setSize: (width: number, height: number) => void;
      measureGpu: typeof measureGpu;
      /** Advances the picture without waiting, then draws once. */
      advance: (seconds: number) => void;
      measure2s: typeof measure2s;
      runFreezeTest: typeof runFreezeTest;
    };
  }
}

window.__MOTION_INSPECTOR__ = {
  selectTheme,
  setPreset,
  applyAspect,
  setFrozen,
  triggerEvent: () => {
    if (!frozen) pulse = 1;
  },
  setVolume: (value) => {
    volume = value;
    volumeInput.value = String(value);
  },
  triggerSurge: () => {
    if (!frozen) surge = 1;
  },
  setSize: (width, height) => {
    canvas.width = overlay.width = width;
    canvas.height = overlay.height = height;
  },
  measureGpu,
  advance: (seconds) => {
    for (let left = seconds; left > 0; left -= 1 / 30) draw(1 / 30);
  },
  measure2s,
  runFreezeTest,
};

applyAspect("16:9");
void selectTheme("city-night").then(() => {
  lastTs = performance.now();
  requestAnimationFrame(tick);
});
