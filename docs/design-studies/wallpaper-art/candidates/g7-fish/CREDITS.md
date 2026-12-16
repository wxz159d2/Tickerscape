# G7 Small Schooling Reef Fish — Stage 1 Candidates

Original photorealistic scientific lateral-profile fish sprites generated for **W08g Stage 1** (`WORK-2026-12-16-sprites.md`). No external photos or web images were used as inputs.

## Provenance
- **Tool & Model**: Google Antigravity built-in `image-generator` (`gemini-nano-banana-3`)
- **Date**: 2026-12-16
- **Background Key Colors**:
  - `a.webp` (`Caesio teres`): flat solid magenta `#FF00FF`
  - `c.webp` (`Pseudanthias squamipinnis`): flat solid pure green `#00FF00` (chosen to avoid color conflict with the fish's orange-pink body and fins)
- **Post-processing**:
  1. Chroma key (`#FF00FF` for `a`, `#00FF00` for `c`) with full color despill and 1px anti-fringe alpha choke.
  2. Tight bounding-box crop to subject, premultiplied-safe `LANCZOS` scaling to 992 px width + 16 px transparent margin on all 4 sides (**1024 px** final length).
  3. 28-iteration 8-neighbor RGB edge-color bleed into all `alpha == 0` pixels (straight alpha, non-premultiplied) to prevent dark or chroma halos under GPU mipmapping.
  4. Exported as sRGB transparent WebP (`exact=True`, EXIF stripped, ≤ 300 KB). Raw PNG masters stored locally in gitignored `art-masters/g7-fish/`.

## Candidates (All 3 Selected by human on 2026-12-16 for diversity)

| Candidate | Species | File | Dimensions | Size | Status |
| --- | --- | --- | --- | --- | --- |
| A | Blue-and-yellow fusilier (*Caesio teres*, 烏尾鮗類) | `a.webp` | 1024×420 | 112.7 KB | **Selected by human (2026-12-16)** |
| B | Blue-green chromis (*Chromis viridis*, 光鰓魚類) | — | — | — | **Selected by human**; pending quota reset (~00:18 local time) |
| C | Female sea goldie anthias (*Pseudanthias squamipinnis*, 花鱸類) | `c.webp` | 1024×503 | 112.7 KB | **Selected by human (2026-12-16)** |

- Self-check sheet: `check.webp` (pure white, pure black, mid-gray, plus real G3-C reef backdrop at 40 / 90 / 180 px lengths).

## Prompt Template
```text
Photorealistic scientific side profile of one single <SPECIES>, exact lateral view, head facing
right, body perfectly straight and horizontal, entire fish visible with generous empty margin on every side.
Accurate anatomy, dorsal, anal and tail fins naturally spread with clean edges, pectoral fin close
to the body, detailed eye, gill cover and fine scales. Soft even neutral studio light, natural
colors, sharp focus from head to tail. Isolated on a perfectly flat solid magenta background,
hex #FF00FF (or pure green #00FF00 for Pseudanthias squamipinnis). No water, no bubbles, no caustics,
no shadow, no blue tint, no perspective, no bent body, no second fish, no text, no watermark.
```

## Terms
[Google Terms of Service](https://policies.google.com/terms) · [Antigravity Additional Terms](https://antigravity.google/terms) · [Generative AI Prohibited Use Policy](https://policies.google.com/terms/generative-ai/use-policy)
