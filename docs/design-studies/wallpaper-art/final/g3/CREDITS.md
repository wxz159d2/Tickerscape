# G3-C Parallax Layer Pack Credits & QA Notes

Generated from the selected **G3-C** Deep Coral Reef plate (`candidates/g3/c.webp`) using Google Antigravity's built-in image generation (`gemini-nano-banana-3`) on 2026-12-16, chroma-keyed with 1px alpha choke and magenta despill.

- **3840×2160 PNG masters**: Stored locally in `art-masters/g3/` (excluded via `.gitignore`).
- **Git-committed assets (2560×1440 WebP, all ≤ 1 MB)**:
  - `00-background.webp` (44.1 KB, opaque deep ocean water column & distant sandy seabed)
  - `10-far.webp` (87.3 KB, transparent distant rock arch & far reef ridge)
  - `20-mid.webp` (242.0 KB, transparent mid-ground coral terraces & sea fans)
  - `40-near.webp` (105.2 KB, transparent foreground reef boulders, brain coral & seagrass)
- **Visual QA checks**:
  - `compare-composite.webp` (side-by-side original vs. re-composited layers)
  - `check-parallax.webp` (overscanned parallax shift check)

## Honest Matte / Compositing Notes
- Magenta chroma edges on `10-far`, `20-mid`, and `40-near` are cleanly defringed with 1px alpha choke and full despill.
- **Known gap to note**: In `00-background.webp`, the lower-center sandy channel floor was inpainted as smooth deep blue water rather than continuing the bright sandy seabed corridor of `c.webp`, and `10-far.webp` terminates cleanly along a horizontal line at ~73% height. When composited together, the lower-center gap between the left and right coral shelves shows dark water instead of sandy seabed. Recommend regenerating `00-background` with extended sandy seabed floor before wiring into `layered-scene`.

## Terms
[Google Terms of Service](https://policies.google.com/terms) · [Antigravity Additional Terms](https://antigravity.google/terms) · [Generative AI Prohibited Use Policy](https://policies.google.com/terms/generative-ai/use-policy)
