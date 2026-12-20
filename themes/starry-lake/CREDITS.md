# Credits

Real-time mirrored lake reflections, perspective water ripples, moonlight glints, twinkling stars, flowing Milky Way, aurora, meteors, boat buoyancy, wind-bent pines/reeds, cabin lantern flicker, and layered valley mist are rendered live with original WebGL2 code. Three pictures are bundled (approved in ADR 0014):

| File | What it is | Source |
| --- | --- | --- |
| `assets/lake-plate.webp` | Starry alpine lake background (boat inpainted out), 2560×1440 | **AI-generated** with Google Antigravity's built-in image generation (`gemini-nano-banana-3`) on 2026-12-16 (`g4-starry-lake/c.webp`), upscaled to 2560×1440 with the boat taken out and the water behind it filled in from the colours around it (2026-12-20). Chosen by the project owner. |
| `assets/boat.webp` | Wooden rowboat sprite with alpha transparency | Cut out of `g4-starry-lake/c.webp` along a hand-drawn outline for this project; edge colours come from the hull itself (2026-12-20) |
| `assets/masks.webp` | Packed RGBA spatial masks (sky, water, foliage sway, foreground occlusion) | Computed from `g4-starry-lake/c.webp` for this project; the sky mask follows the needles by the colour of the painted sky, the water mask follows the painted banks |
| `assets/shore.webp` | Distance from the waterline, where the tide laps, and the reeds in front of the boat | Computed from the same plate for this project |

Terms that apply to the generated picture: [Google Terms of Service](https://policies.google.com/terms), [Antigravity additional terms](https://antigravity.google/terms), [Generative AI prohibited use policy](https://policies.google.com/terms/generative-ai/use-policy).
