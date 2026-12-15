import { LOCALES, type Locale } from "@tickerscape/contracts";

import enCommon from "@locales/en/common.json";
import enSettings from "@locales/en/settings.json";
import enThemes from "@locales/en/themes.json";
import enWebsite from "@locales/en/website.json";

import jaCommon from "@locales/ja/common.json";
import jaSettings from "@locales/ja/settings.json";
import jaThemes from "@locales/ja/themes.json";
import jaWebsite from "@locales/ja/website.json";

import koCommon from "@locales/ko/common.json";
import koSettings from "@locales/ko/settings.json";
import koThemes from "@locales/ko/themes.json";
import koWebsite from "@locales/ko/website.json";

import zhCnCommon from "@locales/zh-CN/common.json";
import zhCnSettings from "@locales/zh-CN/settings.json";
import zhCnThemes from "@locales/zh-CN/themes.json";
import zhCnWebsite from "@locales/zh-CN/website.json";

import zhTwCommon from "@locales/zh-TW/common.json";
import zhTwSettings from "@locales/zh-TW/settings.json";
import zhTwThemes from "@locales/zh-TW/themes.json";
import zhTwWebsite from "@locales/zh-TW/website.json";

type Catalog = Record<string, string>;

const CATALOGS: Record<Locale, Catalog> = {
  "zh-TW": { ...zhTwCommon, ...zhTwSettings, ...zhTwThemes, ...zhTwWebsite },
  "zh-CN": { ...zhCnCommon, ...zhCnSettings, ...zhCnThemes, ...zhCnWebsite },
  en: { ...enCommon, ...enSettings, ...enThemes, ...enWebsite },
  ja: { ...jaCommon, ...jaSettings, ...jaThemes, ...jaWebsite },
  ko: { ...koCommon, ...koSettings, ...koThemes, ...koWebsite },
};

export function t(locale: Locale, key: string): string {
  return CATALOGS[locale]?.[key] ?? CATALOGS.en[key] ?? key;
}

export { LOCALES };
