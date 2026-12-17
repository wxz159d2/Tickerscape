import { IntlMessageFormat } from "intl-messageformat";
import { LOCALES, type LayerPackProblem, type Locale } from "@tickerscape/contracts";

import enCommon from "@locales/en/common.json";
import enLayerStudio from "@locales/en/layer-studio.json";
import enSettings from "@locales/en/settings.json";
import enSymbols from "@locales/en/symbols.json";
import enThemes from "@locales/en/themes.json";

import jaCommon from "@locales/ja/common.json";
import jaLayerStudio from "@locales/ja/layer-studio.json";
import jaSettings from "@locales/ja/settings.json";
import jaSymbols from "@locales/ja/symbols.json";
import jaThemes from "@locales/ja/themes.json";

import koCommon from "@locales/ko/common.json";
import koLayerStudio from "@locales/ko/layer-studio.json";
import koSettings from "@locales/ko/settings.json";
import koSymbols from "@locales/ko/symbols.json";
import koThemes from "@locales/ko/themes.json";

import zhCnCommon from "@locales/zh-CN/common.json";
import zhCnLayerStudio from "@locales/zh-CN/layer-studio.json";
import zhCnSettings from "@locales/zh-CN/settings.json";
import zhCnSymbols from "@locales/zh-CN/symbols.json";
import zhCnThemes from "@locales/zh-CN/themes.json";

import zhTwCommon from "@locales/zh-TW/common.json";
import zhTwLayerStudio from "@locales/zh-TW/layer-studio.json";
import zhTwSettings from "@locales/zh-TW/settings.json";
import zhTwSymbols from "@locales/zh-TW/symbols.json";
import zhTwThemes from "@locales/zh-TW/themes.json";

type Catalog = Record<string, string>;

const CATALOGS: Record<Locale, Catalog> = {
  "zh-TW": { ...zhTwCommon, ...zhTwThemes, ...zhTwLayerStudio, ...zhTwSettings },
  "zh-CN": { ...zhCnCommon, ...zhCnThemes, ...zhCnLayerStudio, ...zhCnSettings },
  en: { ...enCommon, ...enThemes, ...enLayerStudio, ...enSettings },
  ja: { ...jaCommon, ...jaThemes, ...jaLayerStudio, ...jaSettings },
  ko: { ...koCommon, ...koThemes, ...koLayerStudio, ...koSettings },
};

const SYMBOLS: Record<Locale, Catalog> = {
  "zh-TW": zhTwSymbols,
  "zh-CN": zhCnSymbols,
  en: enSymbols,
  ja: jaSymbols,
  ko: koSymbols,
};

export type MarketColorConvention = "red-up" | "green-up";

export function defaultColorConvention(locale: Locale): MarketColorConvention {
  return locale === "en" ? "green-up" : "red-up";
}

export function detectInitialLocale(): Locale {
  if (typeof navigator === "undefined") {
    return "en";
  }
  const lang = navigator.language;
  if (lang.startsWith("zh")) {
    return lang.toLowerCase().includes("cn") || lang.toLowerCase().includes("hans")
      ? "zh-CN"
      : "zh-TW";
  }
  if (lang.startsWith("ja")) return "ja";
  if (lang.startsWith("ko")) return "ko";
  return "en";
}

/**
 * Resolves the startup locale without overwriting an already-saved preference.
 * Returns `shouldPersist: false` when `saved` is a supported locale so startup
 * never clobbers the user's choice with the OS-detected locale.
 */
export function resolveInitialLocale(
  saved: string | null | undefined,
  detected: Locale,
): { locale: Locale; shouldPersist: boolean } {
  if (saved && (LOCALES as readonly string[]).includes(saved)) {
    return { locale: saved as Locale, shouldPersist: false };
  }
  return { locale: detected, shouldPersist: true };
}

export function formatMessage(
  locale: Locale,
  key: string,
  values?: Record<string, string | number>,
): string {
  const catalog = CATALOGS[locale] ?? CATALOGS.en;
  const template = catalog[key] ?? CATALOGS.en[key] ?? key;
  try {
    const formatter = new IntlMessageFormat(template, locale);
    const out = formatter.format(values);
    return Array.isArray(out) ? out.join("") : String(out);
  } catch {
    return template;
  }
}

export function localizeSymbol(locale: Locale, assetId: string): string {
  return SYMBOLS[locale]?.[assetId] ?? SYMBOLS.en[assetId] ?? assetId;
}

export function formatPercent(locale: Locale, pct: number, signed = true): string {
  const formatter = new Intl.NumberFormat(locale, {
    style: "percent",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    signDisplay: signed ? "exceptZero" : "auto",
  });
  return formatter.format(pct / 100);
}

export function formatPrice(locale: Locale, price: number, currency?: string): string {
  const formatter = new Intl.NumberFormat(locale, {
    ...(currency ? { style: "currency", currency } : {}),
    maximumFractionDigits: price >= 100 ? 2 : 4,
  });
  return formatter.format(price);
}

/**
 * Strips redundant trailing zeros after a decimal point while preserving exact precision.
 * e.g. "90500.00000000" -> "90500", "1050.5000" -> "1050.5", "0.004200" -> "0.0042".
 */
export function trimDecimalZeros(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed.includes(".")) return trimmed;
  return trimmed.replace(/(\.\d*?[1-9])0+$/, "$1").replace(/\.0+$/, "");
}

export function changeColorTone(
  pct: number,
  convention: MarketColorConvention,
): "up" | "down" | "flat" {
  if (!Number.isFinite(pct) || Math.abs(pct) < 1e-9) {
    return "flat";
  }
  const isUp = pct > 0;
  if (convention === "red-up") {
    return isUp ? "up" : "down";
  }
  return isUp ? "down" : "up";
}

export function formatBytes(locale: Locale, bytes: number): string {
  const mb = bytes / (1024 * 1024);
  const formatter = new Intl.NumberFormat(locale, {
    maximumFractionDigits: 1,
  });
  if (mb >= 1) {
    return `${formatter.format(mb)} MB`;
  }
  const kb = bytes / 1024;
  return `${formatter.format(kb)} KB`;
}

export function formatDateTime(locale: Locale, tsMs: number): string {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "short",
    timeStyle: "medium",
  }).format(new Date(tsMs));
}

export function formatLayerProblem(locale: Locale, problem: LayerPackProblem): string {
  const key = `layerStudio.problem.${problem.code}`;
  switch (problem.code) {
    case "unrecognized_name":
    case "orphan_file":
      return formatMessage(locale, key, { file: problem.file });
    case "not_png":
      return formatMessage(locale, key, { file: problem.file, reason: problem.reason });
    case "file_too_large":
      return formatMessage(locale, key, {
        file: problem.file,
        size: formatBytes(locale, problem.bytes),
      });
    case "pack_too_large":
      return formatMessage(locale, key, { size: formatBytes(locale, problem.bytes) });
    case "too_few_layers":
    case "too_many_layers":
      return formatMessage(locale, key, { count: problem.count });
    case "no_background":
    case "multiple_backgrounds":
      return formatMessage(locale, key);
    case "too_small":
      return formatMessage(locale, key, { width: problem.width, height: problem.height });
    case "size_mismatch":
      return formatMessage(locale, key, {
        file: problem.file,
        width: problem.width,
        height: problem.height,
      });
    case "background_not_opaque":
    case "layer_not_transparent":
      return formatMessage(locale, key, {
        file: problem.file,
        ratio: formatPercent(locale, problem.ratio * 100, false),
      });
  }
}

export { LOCALES };
