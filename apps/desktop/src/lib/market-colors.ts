import type { Locale } from "@tickerscape/contracts";
import { defaultColorConvention, type MarketColorConvention } from "./i18n.ts";

export type ColorChoice = MarketColorConvention | "auto";

/** Shared by the settings window and the decoder card, which run on the same origin. */
const KEY = "tickerscape.marketColors";

export function loadColorChoice(): ColorChoice {
  try {
    const saved = localStorage.getItem(KEY);
    return saved === "red-up" || saved === "green-up" ? saved : "auto";
  } catch {
    return "auto";
  }
}

export function saveColorChoice(choice: ColorChoice): void {
  try {
    localStorage.setItem(KEY, choice);
  } catch {
    // The choice then lasts until the window closes
  }
}

export function resolveColors(choice: ColorChoice, locale: Locale): MarketColorConvention {
  return choice === "auto" ? defaultColorConvention(locale) : choice;
}
