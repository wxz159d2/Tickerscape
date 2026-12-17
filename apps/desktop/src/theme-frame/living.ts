import type { LivingTheme } from "@tickerscape/theme-sdk/webgl";
import { startThemeFrame } from "./runner.ts";

/** Runs a theme made with `createLivingTheme` in its sandboxed frame. */
export function startLivingTheme<P>(theme: LivingTheme<P>): void {
  void startThemeFrame({
    eventSeconds: theme.eventSeconds,
    preload: () => theme.preload(),
    draw: (ctx, picture) => theme.render(ctx, picture),
  });
}
