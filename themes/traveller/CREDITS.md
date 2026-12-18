# Credits

The drifting sky, sea of clouds, deformable cloak/hair mesh, foreground flower sway, petals, golden flecks, birds, and lantern light are rendered live with original WebGL2 code. The layered pictures are derived from the plate approved in ADR 0014 (`g5/c.webp`, **AI-generated** with Google Antigravity's built-in image generation `gemini-nano-banana-3` on 2026-12-16):

| File | What it is | Source |
| --- | --- | --- |
| `assets/bg.webp` | Cleanly inpainted twilight hillside & valley plate (traveller and lantern removed), 2560×1440 | Derived from the approved `g5/c.webp` plate via Google Antigravity image editing (`gemini-nano-banana-3`) on 2026-12-18; untouched regions blended pixel-for-pixel from the approved plate. |
| `assets/traveller.webp` | Grass-free transparent RGBA cutout of the seated traveller and brass lantern with completed cloak hem and boots | Derived from the approved `g5/c.webp` plate via Google Antigravity image editing (`gemini-nano-banana-3`) and chroma-key matting on 2026-12-18. |
| `assets/foreground.webp` | Independent transparent RGBA foreground wildflowers and grass tufts overlapping the lower cloak hem | Extracted directly from the approved `g5/c.webp` plate on 2026-12-18. |
| `assets/masks.webp` | Lossless packed masks (G = hillside grass, B = scene depth) | Recomputed directly from `assets/bg.webp` on 2026-12-18. |

Terms that apply to the generated/derived pictures: [Google Terms of Service](https://policies.google.com/terms), [Antigravity additional terms](https://antigravity.google/terms), [Generative AI prohibited use policy](https://policies.google.com/terms/generative-ai/use-policy).
