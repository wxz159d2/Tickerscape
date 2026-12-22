import { DEFAULT_INK_PARAMS, renderInkFlow } from "@tickerscape/theme-ink-flow";
import { startThemeFrame } from "../runner.ts";

void startThemeFrame({
  eventSeconds: 2,
  draw: (ctx, { params, pulse, surge, ...rest }) =>
    renderInkFlow(ctx, {
      ...rest,
      params: { ...DEFAULT_INK_PARAMS, ...params },
      bloomPulse: pulse,
      surgePulse: surge,
    }),
});
