# G6 Mature Chinese Garlic Chives (Allium tuberosum / 韭菜) — Stage 1 Candidates

Original photorealistic botanical sprites generated for **W08g Stage 1** (`WORK-2026-12-16-sprites.md`). No external photos or web images were used as inputs.

## Provenance
- **Tool & Model**: Google Antigravity built-in `image-generator` (`gemini-nano-banana-3`)
- **Date**: 2026-12-16
- **Post-processing**:
  1. Solid `#FF00FF` magenta chroma key with despill and 1px anti-fringe alpha choke.
  2. Tight bounding-box crop to subject, premultiplied-safe `LANCZOS` scaling to 992 px height + 16 px transparent margin on all 4 sides (**1024 px** final height).
  3. 28-iteration 8-neighbor RGB edge-color bleed into all `alpha == 0` pixels (straight alpha, non-premultiplied) to prevent dark or magenta halos under GPU mipmapping.
  4. Exported as sRGB transparent WebP (`exact=True`, EXIF stripped, ≤ 300 KB). Raw PNG masters stored locally in gitignored `art-masters/g6-leek/`.

## Candidates (All 3 Selected by human on 2026-12-16 for diversity)

| Candidate | File | Dimensions | Size | Pose |
| --- | --- | --- | --- | --- |
| A | `a.webp` | 959×1024 | 220.9 KB | Upright fan-shaped clump with gentle outward-arching tips (**Selected**) |
| B | `b.webp` | 708×1024 | 178.1 KB | Fuller slightly asymmetric clump arching gently rightward (**Selected**) |
| C | `c.webp` | 951×1024 | 270.4 KB | Tall slender clump with graceful weeping outer blades (**Selected**) |

- Self-check sheet: `check.webp` (pure white, pure black, mid-gray, plus real G2-B field backdrop at 40 / 80 / 160 px heights).

## Prompt Template
```text
Photorealistic botanical side view of one single clump of mature Chinese garlic chives
(Allium tuberosum), eye level, centered, full plant visible with generous empty margin on every side.
About thirty flat, narrow, solid strap-like dark green leaves rising from one tight base, varied
lengths, overlapping, tips arching naturally, a few leaves creased, a few tips slightly yellowed.
Short pale white-green sheaths at the base. Soft even neutral daylight, no cast shadow, fine leaf
veins, sharp focus from base to tips. Isolated on a perfectly flat solid magenta background, hex #FF00FF.
No soil, no pot, no roots, no flowers, no round hollow leaves, no thick white stalk, no grass,
no text, no watermark.
```
(Each candidate A / B / C used a distinct pose variation.)

## Terms
[Google Terms of Service](https://policies.google.com/terms) · [Antigravity Additional Terms](https://antigravity.google/terms) · [Generative AI Prohibited Use Policy](https://policies.google.com/terms/generative-ai/use-policy)
