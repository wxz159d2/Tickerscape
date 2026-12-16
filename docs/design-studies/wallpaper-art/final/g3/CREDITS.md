# G3-C Parallax Layer Pack Credits & QA Notes

Generated from the selected **G3-C** Deep Coral Reef plate (`candidates/g3/c.webp`) using Google Antigravity's built-in image generation (`gemini-nano-banana-3`) on 2026-12-16, chroma-keyed with soft Gaussian edge feathering, underwater ambient edge color blending, contact-shadow grounding on `20-mid`, tone-matched sandy seabed on `00-background`, and 72px bottom-edge feathering on `10-far`.

- **3840×2160 PNG masters**: Stored locally in `art-masters/g3/` (excluded via `.gitignore`).
- **Git-committed assets (2560×1440 WebP, all ≤ 1 MB)**:
  - `00-background.webp` (132.6 KB, opaque deep ocean water column with tone-matched rippled sandy seabed corridor)
  - `10-far.webp` (89.4 KB, transparent distant rock arch & far reef ridge with atmospheric haze feathering)
  - `20-mid.webp` (255.5 KB, transparent mid-ground coral terraces & sea fans with grounded contact shadow)
  - `40-near.webp` (92.3 KB, transparent foreground reef boulders, brain coral & seagrass)
- **Visual QA checks**:
  - `compare-composite.webp` (side-by-side original vs. re-composited 4-layer stack — seamless sandy seabed corridor, zero magenta fringe)
  - `check-parallax.webp` (overscanned parallax shift check — zero holes)

## Terms
[Google Terms of Service](https://policies.google.com/terms) · [Antigravity Additional Terms](https://antigravity.google/terms) · [Generative AI Prohibited Use Policy](https://policies.google.com/terms/generative-ai/use-policy)
