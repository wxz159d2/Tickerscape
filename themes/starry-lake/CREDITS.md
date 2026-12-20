# Credits

Real-time mirrored lake reflections, perspective water ripples, moonlight glints, twinkling stars, flowing Milky Way, aurora, meteors, boat buoyancy, wind-bent pines/reeds, cabin lantern flicker, and layered valley mist are rendered live with original WebGL2 code. Three pictures are bundled (approved in ADR 0014):

| File | What it is | Source |
| --- | --- | --- |
| `assets/lake-plate.webp` | Starry alpine lake background (boat inpainted out), 2560×1440 | **AI-generated** with Google Antigravity's built-in image generation (`gemini-nano-banana-3`) on 2026-12-16 (`g4-starry-lake/c.webp`), upscaled to 2560×1440 with boat region cleanly painted out for live buoyancy rendering. Chosen by the project owner. |
| `assets/boat.webp` | Wooden rowboat sprite with alpha transparency | Extracted directly from `g4-starry-lake/c.webp` for this project |
| `assets/masks.webp` | Packed RGBA spatial masks (sky, water, foliage sway, foreground occlusion) | Computed from `g4-starry-lake/c.webp` for this project; the sky mask follows the needles by the colour of the painted sky |

Terms that apply to the generated picture: [Google Terms of Service](https://policies.google.com/terms), [Antigravity additional terms](https://antigravity.google/terms), [Generative AI prohibited use policy](https://policies.google.com/terms/generative-ai/use-policy).
