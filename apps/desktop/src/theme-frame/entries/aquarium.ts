import {
  DEFAULT_AQUARIUM_PARAMS,
  preloadAquarium,
  renderAquarium,
} from "@tickerscape/theme-aquarium";
import { startThemeFrame } from "../runner.ts";

void startThemeFrame({
  eventSeconds: 1.4,
  preload: preloadAquarium,
  draw: (ctx, { params, pulse, surge, ...rest }) =>
    renderAquarium(ctx, {
      ...rest,
      params: { ...DEFAULT_AQUARIUM_PARAMS, ...params },
      feedPulse: pulse,
      surgePulse: surge,
    }),
});
