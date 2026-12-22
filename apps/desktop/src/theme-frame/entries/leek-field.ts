import {
  DEFAULT_LEEK_PARAMS,
  preloadLeekField,
  renderLeekField,
} from "@tickerscape/theme-leek-field";
import { startThemeFrame } from "../runner.ts";

void startThemeFrame({
  eventSeconds: 1.4,
  preload: preloadLeekField,
  draw: (ctx, { params, pulse, surge, ...rest }) =>
    renderLeekField(ctx, {
      ...rest,
      params: { ...DEFAULT_LEEK_PARAMS, ...params },
      cutPulse: pulse,
      surgePulse: surge,
    }),
});
