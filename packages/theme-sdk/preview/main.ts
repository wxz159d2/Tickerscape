import type { Locale, SessionState, ThemeManifest } from "@tickerscape/contracts";
import {
  createIframeTransport,
  createSandboxedIframe,
  ThemeChannel,
} from "@tickerscape/theme-runtime";
import { REPLAY_SCENARIOS, replayEventsBetween, sampleReplay } from "../src/replay.ts";

type Catalog = Record<string, string>;

/** Params of the built-in themes that follow the trading volume. */
const VOLUME_PARAMS = new Set([
  "insects",
  "school",
  "plankton",
  "ripples",
  "meteors",
  "drops",
  "seeds",
]);
/** These names mean volume in some themes only, so the default binding decides. */
const boundToVolume = (theme: string, param: string): boolean =>
  VOLUME_PARAMS.has(param) ||
  (theme === "city-night" && param === "rain") ||
  (theme === "traveller" && param === "birds");

function detectBrowserLocale(): Locale {
  const langs = navigator.languages?.length ? navigator.languages : [navigator.language || "en"];
  for (const raw of langs) {
    const tag = raw.toLowerCase();
    if (tag.startsWith("zh-tw") || tag.startsWith("zh-hk") || tag.startsWith("zh-hant")) {
      return "zh-TW";
    }
    if (tag.startsWith("zh")) return "zh-CN";
    if (tag.startsWith("ja")) return "ja";
    if (tag.startsWith("ko")) return "ko";
    if (tag.startsWith("en")) return "en";
  }
  return "en";
}

async function boot(): Promise<void> {
  const [manifestRes, guestHtmlRes, localesRes] = await Promise.all([
    fetch("/__tickerscape/manifest.json"),
    fetch("/__tickerscape/guest.html"),
    fetch("/__tickerscape/locales.json"),
  ]);
  const manifest = (await manifestRes.json()) as ThemeManifest;
  const guestHtml = await guestHtmlRes.text();
  const catalogs = (await localesRes.json()) as Partial<Record<Locale, Catalog>>;

  const locale = detectBrowserLocale();
  document.documentElement.lang = locale;
  const t = (key: string): string => catalogs[locale]?.[key] ?? catalogs.en?.[key] ?? key;

  document.title = t("preview.title");
  for (const el of document.querySelectorAll<HTMLElement>("[data-i18n]")) {
    const key = el.dataset.i18n;
    if (key) el.textContent = t(key);
  }

  const titleEl = document.getElementById("theme-title");
  const metaEl = document.getElementById("theme-meta");
  const perfFpsEl = document.getElementById("perf-fps");
  const perfMsEl = document.getElementById("perf-ms");
  const perfTargetEl = document.getElementById("perf-target");
  const stage = document.getElementById("stage");
  const slidersBox = document.getElementById("param-sliders");
  const eventsBox = document.getElementById("event-buttons");
  const eventsSection = document.getElementById("events-section");
  const replayBox = document.getElementById("replay-buttons");
  const sessionBox = document.getElementById("session-buttons");
  const freezeBtn = document.getElementById("freeze-btn") as HTMLButtonElement | null;
  const fps30Btn = document.getElementById("fps-30") as HTMLButtonElement | null;
  const fps10Btn = document.getElementById("fps-10") as HTMLButtonElement | null;

  if (!stage || !slidersBox || !eventsBox || !replayBox || !sessionBox) return;

  if (titleEl) titleEl.textContent = manifest.id;
  if (metaEl) {
    metaEl.textContent = `v${manifest.version} · protocol ${manifest.protocol} · sandbox="allow-scripts"`;
  }

  // Mount the theme inside the exact same strict sandbox iframe used in production.
  const iframe = createSandboxedIframe(document, { srcdoc: guestHtml });
  stage.appendChild(iframe);

  const currentParams: Record<string, number> = {};
  for (const p of manifest.params) {
    currentParams[p.name] = p.default;
  }

  const channel = new ThemeChannel(createIframeTransport(iframe), {
    manifest,
    locale,
    initialParams: currentParams,
    onPerf(sample, effectiveFps) {
      if (perfFpsEl) perfFpsEl.textContent = String(sample.fps);
      if (perfMsEl) perfMsEl.textContent = `${sample.frameMs.toFixed(2)} ms`;
      if (perfTargetEl) perfTargetEl.textContent = String(effectiveFps);
    },
  });

  // Dynamic parameter sliders from manifest.json
  const sliderInputs = new Map<string, { input: HTMLInputElement; readout: HTMLElement }>();
  for (const param of manifest.params) {
    const wrap = document.createElement("label");
    wrap.className = "slider";
    const top = document.createElement("div");
    top.className = "slider-top";
    const nameEl = document.createElement("span");
    nameEl.textContent = param.name;
    nameEl.title = param.description;
    const readout = document.createElement("code");
    readout.textContent = param.default.toFixed(2);
    top.append(nameEl, readout);

    const input = document.createElement("input");
    input.type = "range";
    input.min = "0";
    input.max = "1";
    input.step = "0.01";
    input.value = String(param.default);
    input.addEventListener("input", () => {
      const val = Number(input.value);
      currentParams[param.name] = val;
      readout.textContent = val.toFixed(2);
      setReplay("manual");
      channel.sendParams({ [param.name]: val });
    });

    wrap.append(top, input);
    slidersBox.appendChild(wrap);
    sliderInputs.set(param.name, { input, readout });
  }

  // Dynamic event buttons from manifest.json
  const declaredEventNames = new Set(manifest.events.map((e) => e.name));
  if (manifest.events.length === 0 && eventsSection) {
    eventsSection.style.display = "none";
  } else {
    for (const ev of manifest.events) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = ev.name;
      btn.title = ev.description;
      btn.addEventListener("click", () => {
        channel.sendEvent(ev.name, 1);
      });
      eventsBox.appendChild(btn);
    }
  }

  // Replay scenarios (manual / rally-day / crash-day / sideways-day)
  type ReplayMode = "manual" | "rally-day" | "crash-day" | "sideways-day";
  let replayMode: ReplayMode = "manual";
  let replayStartMs = performance.now();
  let lastProgress = 0;
  const replayButtons = new Map<string, HTMLButtonElement>();

  function setReplay(mode: ReplayMode): void {
    replayMode = mode;
    replayStartMs = performance.now();
    lastProgress = 0;
    for (const [key, b] of replayButtons) {
      b.classList.toggle("active", key === mode);
    }
  }

  const replayOptions: ReplayMode[] = ["manual", "rally-day", "crash-day", "sideways-day"];
  for (const mode of replayOptions) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = t(`preview.replay.${mode}`);
    if (mode === "manual") btn.classList.add("active");
    btn.addEventListener("click", () => setReplay(mode));
    replayBox.appendChild(btn);
    replayButtons.set(mode, btn);
  }

  // Market sessions (pre / open / post / closed)
  const sessions: SessionState[] = ["pre", "open", "post", "closed"];
  const sessionButtons = new Map<SessionState, HTMLButtonElement>();
  for (const s of sessions) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = t(`preview.session.${s}`);
    if (s === "open") btn.classList.add("active");
    btn.addEventListener("click", () => {
      for (const [k, b] of sessionButtons) b.classList.toggle("active", k === s);
      channel.setSession(s);
    });
    sessionBox.appendChild(btn);
    sessionButtons.set(s, btn);
  }

  // Boss key freeze toggle
  let frozen = false;
  freezeBtn?.addEventListener("click", () => {
    frozen = !frozen;
    freezeBtn.classList.toggle("active", frozen);
    channel.setFreeze(frozen);
  });

  // Target FPS switch (30 / 10)
  function applyFps(target: number): void {
    fps30Btn?.classList.toggle("active", target === 30);
    fps10Btn?.classList.toggle("active", target === 10);
    channel.setExternalFpsCap(target === 30 ? null : target);
    if (perfTargetEl) perfTargetEl.textContent = String(channel.targetFps);
  }
  fps30Btn?.addEventListener("click", () => applyFps(30));
  fps10Btn?.addEventListener("click", () => applyFps(10));

  // Push replay parameters and fire keyframe events once per crossing
  window.setInterval(() => {
    if (replayMode === "manual") return;
    const scenario = REPLAY_SCENARIOS[replayMode];
    const progress =
      ((performance.now() - replayStartMs) % scenario.durationMs) / scenario.durationMs;
    // The replay clock runs on while frozen, so events passed meanwhile are dropped.
    const events = replayEventsBetween(scenario, lastProgress, progress);
    lastProgress = progress;
    if (frozen) return;
    const sample = sampleReplay(scenario, progress);
    const mood = sample.params.mood ?? 0.5;
    const energy = sample.params.energy ?? 0.4;
    const wind = sample.params.wind ?? 0.3;
    const light = sample.params.light ?? 0.6;
    const weather = sample.params.weather ?? 0.2;
    const calm = sample.params.calm ?? 0.1;

    // Map replay signals to every declared param on the theme manifest
    const mapped: Record<string, number> = {};
    for (const p of manifest.params) {
      const k = p.name;
      if (boundToVolume(manifest.id, k)) {
        mapped[k] = sample.params.volume ?? p.default;
      } else if (k in sample.params) {
        mapped[k] = sample.params[k] ?? p.default;
      } else if (k === "growth" || k === "skyGlow" || k === "buoyancy" || k === "warmth") {
        mapped[k] = mood;
      } else if (k === "traffic" || k === "activity" || k === "flow") {
        mapped[k] = energy;
      } else if (
        k === "sunlight" ||
        k === "lights" ||
        k === "clarity" ||
        k === "streams" ||
        k === "brightness"
      ) {
        mapped[k] = light;
      } else if (k === "rain" || k === "fog" || k === "mist") {
        mapped[k] = weather;
      } else if (k === "bubbles") {
        mapped[k] = wind;
      } else if (k === "glow") {
        mapped[k] = 1 - weather;
      } else {
        mapped[k] = calm;
      }
      const ui = sliderInputs.get(k);
      if (ui) {
        ui.input.value = String(mapped[k]);
        ui.readout.textContent = mapped[k].toFixed(2);
      }
    }
    channel.sendParams(mapped);
    channel.setSession(sample.session);

    // An event the theme does not declare is left out: substituting another one
    // would show, say, fireworks on a crash day.
    for (const event of events) {
      if (declaredEventNames.has(event.name)) channel.sendEvent(event.name, event.intensity);
    }
  }, 500);
}

void boot();
