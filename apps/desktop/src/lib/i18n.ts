import { IntlMessageFormat } from "intl-messageformat";
import { LOCALES, type Locale } from "@tickerscape/contracts";

import enCommon from "@locales/en/common.json";
import jaCommon from "@locales/ja/common.json";
import koCommon from "@locales/ko/common.json";
import zhCnCommon from "@locales/zh-CN/common.json";
import zhTwCommon from "@locales/zh-TW/common.json";

type Catalog = Record<string, string>;

const CATALOGS: Record<Locale, Catalog> = {
  "zh-TW": zhTwCommon,
  "zh-CN": zhCnCommon,
  en: enCommon,
  ja: jaCommon,
  ko: koCommon,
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

export { LOCALES };
