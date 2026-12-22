import type { Locale, VolumeStatusInfo } from "@tickerscape/contracts";
import { formatMessage } from "./i18n.ts";

export interface FormattedVolumeStatus {
  tone: "muted" | "warming" | "ready" | "surge";
  text: string;
}

/** Formats a per-asset volume status for the watchlist UI (decision 0023). */
export function formatVolumeStatus(
  locale: Locale,
  status: VolumeStatusInfo | undefined,
): FormattedVolumeStatus {
  if (!status || status.state === "no_data") {
    return {
      tone: "muted",
      text: formatMessage(locale, "settings.watchlist.volume.noData"),
    };
  }
  const metric = formatMessage(
    locale,
    status.isTicks ? "settings.watchlist.volume.ticksLabel" : "settings.watchlist.volume.label",
  );
  switch (status.state) {
    case "warming_up":
      return {
        tone: "warming",
        text: formatMessage(locale, "settings.watchlist.volume.warmingUp", { metric }),
      };
    case "thin":
      return {
        tone: "muted",
        text: formatMessage(locale, "settings.watchlist.volume.thin", { metric }),
      };
    case "ready": {
      const safe = Number.isFinite(status.multiple) && status.multiple >= 0 ? status.multiple : 0;
      const multiple = safe >= 10 ? safe.toFixed(0) : safe.toFixed(1);
      return {
        tone: safe >= 2.0 ? "surge" : "ready",
        text: formatMessage(locale, "settings.watchlist.volume.ready", { metric, multiple }),
      };
    }
  }
}
