# Credits

The drifting sky, sea of clouds, deformable cloak/hair mesh, foreground flower sway, petals, golden flecks, birds, and lantern light are rendered live with original WebGL2 code. All layered pictures are derived from the plate approved in ADR 0014 (`g5/c.webp`, **AI-generated** with Google Antigravity's built-in image generation `gemini-nano-banana-3` on 2026-12-16):

| File | What it is | Source |
| --- | --- | --- |
| `assets/bg.webp` | Cleanly inpainted twilight sky, distant mountain ridges, and misty valley floor (traveller, lantern, and foreground hillside removed), 2560×1440 | Derived from the approved `g5/c.webp` plate via Google Antigravity image editing (`gemini-nano-banana-3`) on 2026-12-18; untouched upper sky/ridges blended pixel-for-pixel from the approved plate. |
| `assets/hill.webp` | Independent transparent RGBA foreground hillside, grass blades, and wildflowers, 2560×1440 | Cut from the approved `g5/c.webp` hillside, its edge cleaned for this project, then restored at 4K on a transparent background with Gemini in Google AI Studio by the project owner on 2026-12-20 and scaled down. |
| `assets/traveller.webp` | Grass-free transparent RGBA cutout of the seated traveller and brass lantern with completed cloak hem and boots | Derived from the approved `g5/c.webp` plate via Google Antigravity image editing (`gemini-nano-banana-3`) on 2026-12-18, then restored at 4K on a transparent background with Gemini in Google AI Studio by the project owner on 2026-12-20 and scaled down. |
| `assets/foreground.webp` | Independent transparent RGBA foreground wildflowers and grass tufts overlapping the lower cloak hem | Extracted directly from the approved `g5/c.webp` plate with foreground edge decontamination on 2026-12-18; verified by `scripts/check-cutout-edges.py` (`fringeRatio = 0.022`). |
| `assets/masks.webp` | Lossless 2560×1440 RGB mask (`B` channel only = distant mountain/ridge depth; `R` and `G` unused/zero) | Recomputed directly from `assets/bg.webp` at matching 2560×1440 resolution on 2026-12-18. |

Terms that apply to the generated/derived pictures: [Google Terms of Service](https://policies.google.com/terms), [Antigravity additional terms](https://antigravity.google/terms), [Generative AI prohibited use policy](https://policies.google.com/terms/generative-ai/use-policy).
