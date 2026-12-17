import {
  DEFAULT_STARRY_LAKE_PARAMS,
  preloadStarryLake,
  renderStarryLake,
} from "@tickerscape/theme-starry-lake";
import { startThemeFrame } from "../runner.ts";

void startThemeFrame({
  eventSeconds: 5.5,
  preload: preloadStarryLake,
  draw: (ctx, { params, pulse, ...rest }) =>
    renderStarryLake(ctx, {
      ...rest,
      params: { ...DEFAULT_STARRY_LAKE_PARAMS, ...params },
      meteorShowerPulse: pulse,
    }),
});
