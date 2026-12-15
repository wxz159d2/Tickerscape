# `@tickerscape/theme-sdk` — Build Your First Theme in 10 Minutes

Tickerscape themes are lightweight, sandboxed visual scenes driven strictly by `0..1` visual parameters and named events (`docs/contracts/theme-protocol.md`). Themes never see API keys, asset symbols, prices, or user settings, and run inside a network-free `<iframe sandbox="allow-scripts">`.

## 1. Copy the Starter Template (1 min)

Copy `packages/theme-sdk/templates/starter/` into `themes/<your-theme-id>/`:

```text
themes/my-theme/
  manifest.json          # Declares params (0..1), events, and default FPS
  bindings.default.json  # Suggested signal -> param bindings
  CREDITS.md             # Asset provenance and licenses
  package.json
  src/
    index.ts             # Parameter clamping, Boss Key freeze, render entry
    scene.ts             # Drawing logic (Canvas 2D or WebGL2 via @tickerscape/theme-sdk/webgl)
```

## 2. Declare Parameters & Events in `manifest.json` (2 min)

Every parameter your theme accepts must be declared in `manifest.json` with a `0..1` default. Undeclared keys are dropped by `@tickerscape/theme-runtime`.

```json
{
  "id": "my-theme",
  "version": "0.1.0",
  "protocol": 0,
  "entry": "index.html",
  "defaultFps": 30,
  "params": [
    { "name": "warmth", "description": "Horizon color warmth", "default": 0.5 },
    { "name": "activity", "description": "Motion speed", "default": 0.35 },
    { "name": "brightness", "description": "Glow intensity", "default": 0.55 },
    { "name": "mist", "description": "Atmosphere density", "default": 0.2 }
  ],
  "events": [
    { "name": "pulse", "description": "One-shot visual accent" }
  ]
}
```

## 3. Implement Your Scene & Boss Key Freeze (4 min)

Follow `templates/starter/src/index.ts` and `scene.ts`:

- Clamp every parameter to `[0, 1]`.
- When `frozen === true` (Boss Key), immediately return neutral, calm values with zero market cues (must settle within 100 ms).
- Use `connectTheme` from `@tickerscape/theme-sdk` for automatic parameter smoothing (`ParamSmoother`), FPS capping, and `perf` reporting.
- For GPU-accelerated scenes, import `createSceneRenderer`, `QuadBatch`, and shader helpers from `@tickerscape/theme-sdk/webgl`.

## 4. Preview Locally in the Production Sandbox (3 min)

Run the built-in local preview server against any theme directory:

```powershell
pnpm theme:preview packages/theme-sdk/templates/starter
pnpm theme:preview themes/city-night
pnpm theme:preview themes/ink-flow
pnpm theme:preview themes/leek-field
pnpm theme:preview themes/aquarium
pnpm theme:preview themes/layered-scene
```

The previewer mounts your theme inside the exact same `sandbox="allow-scripts"` iframe (`@tickerscape/theme-runtime`) with `connect-src 'none'`, generates sliders & event buttons from `manifest.json`, lets you test **Rally Day**, **Crash Day**, and **Sideways Day** historical replays, toggle `pre`/`open`/`post`/`closed` sessions, test Boss Key freeze, switch between `30 fps` and `10 fps`, and monitor live reported FPS and frame time.

## Acceptance Checklist

Before submitting a theme:
1. Test **Rally Day**, **Crash Day**, **Sideways Day**, and **Boss Key Freeze** in `pnpm theme:preview`.
2. Confirm smooth transitions with no sudden jumps.
3. Confirm 30 fps target and proper 10 fps downgrade on battery saver.
4. Document all assets (or procedural origin) in `CREDITS.md`.
