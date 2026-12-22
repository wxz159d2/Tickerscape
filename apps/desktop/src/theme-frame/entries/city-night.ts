import {
  DEFAULT_CITY_PARAMS,
  preloadCityNight,
  renderCityNight,
} from "@tickerscape/theme-city-night";
import { startThemeFrame } from "../runner.ts";

void startThemeFrame({
  eventSeconds: 6,
  preload: preloadCityNight,
  draw: (ctx, { params, pulse, surge, ...rest }) =>
    renderCityNight(ctx, {
      ...rest,
      params: { ...DEFAULT_CITY_PARAMS, ...params },
      fireworksPulse: pulse,
      surgePulse: surge,
    }),
});
