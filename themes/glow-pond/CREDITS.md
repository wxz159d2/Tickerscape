# Credits

Fireflies, their light on the fox and the water, ripples, mist, twinkling stars, falling leaves, opening lilies, willow frond sway, and the movements of the fox are rendered live with original WebGL2 code. The bundled pictures derive from a plate approved in ADR 0014 and split into foreground/background layers per `docs/conventions/layer-extraction.md` and ADR 0019:

| File | What it is | Source |
| --- | --- | --- |
| `assets/pond.webp` | Clean nocturnal pond background plate (sky, distant forest, open water, water lilies & lily pads), 2560×1440 RGB | Derived from the ADR 0014 plate (`g4-glow-pond/b.webp`, **AI-generated** with Google Antigravity `gemini-nano-banana-3` on 2026-12-16) by removing the fox, mossy fallen log, and near left/right framing trunks with `gemini-nano-banana-3` inpainting and seamlessly compositing with untouched sky, horizon, and water lily pixels from the original plate. |
| `assets/fox-log.webp` | Foreground red fox, mossy fallen log, and lower-left ferns, 1534×794 RGBA (tight-cropped, edge-padded) | Extracted from the ADR 0014 plate via known-background alpha matting, regularized foreground color restoration, and 18-pass outward RGB edge padding. |
| `assets/trunk-left.webp` | Near left framing tree trunk, roots, and overhanging canopy, 1098×1032 RGBA (tight-cropped, edge-padded) | Extracted from the ADR 0014 plate via known-background alpha matting, regularized foreground color restoration, and 18-pass outward RGB edge padding. |
| `assets/trunk-right.webp` | Near right framing willow trunk, roots, and hanging fronds, 968×1044 RGBA (tight-cropped, edge-padded) | Extracted from the ADR 0014 plate via known-background alpha matting, regularized foreground color restoration, and 18-pass outward RGB edge padding. |
| `assets/masks.webp` | Packed 2560×1440 lossless RGB masks (see `src/index.ts`) | Recomputed at full base-image resolution from the inpainted `pond.webp` plate (open water `R` extended behind removed log/fox; unused `G` zeroed; background depth `B` aligned to sky/treeline/reeds). |

Terms that apply to the generated and edited pictures: [Google Terms of Service](https://policies.google.com/terms), [Antigravity additional terms](https://antigravity.google/terms), [Generative AI prohibited use policy](https://policies.google.com/terms/generative-ai/use-policy).
