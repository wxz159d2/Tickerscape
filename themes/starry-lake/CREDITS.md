# Credits

Real-time mirrored lake reflections, perspective water ripples, moonlight glints, twinkling stars, flowing Milky Way, aurora, meteors, boat buoyancy, MeshGrid wind-bent pines & reeds, cabin lantern flicker, and layered valley mist are rendered live with original WebGL2 code. All bundled pictures derive from the ADR 0014 plate and follow `docs/conventions/layer-extraction.md` and ADR 0019:

| File | What it is | Source |
| --- | --- | --- |
| `assets/lake-plate.webp` | Clean starry alpine lake background (foreground pines, lower-right reeds, and boat inpainted out), 2560×1440 RGB | Derived from the ADR 0014 plate (`g4-starry-lake/c.webp`, **AI-generated** with Google Antigravity `gemini-nano-banana-3` on 2026-12-16) by removing the left/right foreground pines and lower-right reeds with `gemini-nano-banana-3` inpainting and compositing with untouched central moon, Milky Way, mountains, cabin, and shoreline pixels. |
| `assets/pines-left.webp` | Left foreground pine trees, 630×930 RGBA (tight-cropped, edge-padded) | Extracted from the ADR 0014 plate via known-background alpha matting, regularized foreground color restoration, and 18-pass outward RGB edge padding. |
| `assets/pines-right.webp` | Right foreground pine trees, 506×510 RGBA (tight-cropped, edge-padded) | Extracted from the ADR 0014 plate via known-background alpha matting, regularized foreground color restoration, and 18-pass outward RGB edge padding. |
| `assets/reeds-right.webp` | Lower-right foreground reeds, 628×482 RGBA (tight-cropped, edge-padded) | Extracted from the ADR 0014 plate via known-background alpha matting, regularized foreground color restoration, and 18-pass outward RGB edge padding. |
| `assets/boat.webp` | Wooden rowboat sprite with alpha transparency | Extracted directly from `g4-starry-lake/c.webp` for this project. |
| `assets/masks.webp` | Packed 2560×1440 lossless RGB spatial masks (see `src/index.ts`) | Recomputed at full base-image resolution from the inpainted `lake-plate.webp` (sky `R` extended behind pines; water `G` extended behind reeds; unused `B` zeroed). |

Terms that apply to the generated and edited pictures: [Google Terms of Service](https://policies.google.com/terms), [Antigravity additional terms](https://antigravity.google/terms), [Generative AI prohibited use policy](https://policies.google.com/terms/generative-ai/use-policy).
