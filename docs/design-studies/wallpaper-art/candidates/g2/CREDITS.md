# G2 韭菜田候選構圖 — 來源與授權紀錄（CREDITS）

> 條款提醒：以下圖片皆由 AI 生圖模型原創生成（無人物、無建築、無電線桿、無文字與 Logo）。選定候選後再依 `docs/contracts/layer-pack.md` 拆成 `00-background`（含 `.up`/`.down`）、`10-far`、`20-mid`、`40-near` 圖層包。該工具輸出內容是否允許隨開源專案再散布，待 `human` 確認條款後決定。

## 共通資訊

- **產生工具與模型**：Google Antigravity 內建生圖代理（Nano Banana / `gemini-nano-banana-3`）
- **生成日期**：2026-12-15
- **後製步驟**：原生 16:9 輸出以 Python `Pillow 13.0.0`（`LANCZOS`）縮放至 1920×1080，轉存為無 EXIF/GPS 中繼資料之 WebP（`quality=90, method=6`），每張皆低於 600 KB。
- **工具使用條款連結**：
  - Google Generative AI Terms of Service: <https://policies.google.com/terms/generative-ai>
  - Gemini API Additional Terms of Service: <https://ai.google.dev/gemini-api/terms>

## 候選總覽

| 候選 | 風格特點 | 尺寸 / 大小 |
| --- | --- | --- |
| [a.webp](a.webp) | 梯田式彎曲黑土田埂、山谷薄霧、金黃逆光遠山與底部韭菜葉剪影 | 1920×1080 · 222.5 KB |
| [b.webp](b.webp) | **（human 已選定）**暖橘金夕陽直透霧谷、開闊斜坡田埂、前景左下與右下失焦葉片 | 1920×1080 · 238.7 KB |
| [c.webp](c.webp) | 繪畫感藍紫玫瑰黃昏山谷、柔和雲層、開闊整齊土壟 | 1920×1080 · 152.4 KB |

## 各候選完整 Prompt

### Candidate A (`a.webp`)

```text
Wide cinematic establishing view of a peaceful rural terraced vegetable field at golden-hour dusk,
backlit by a warm low sunset glow behind distant misty blue-violet mountain silhouettes. Soft thin
mist drifting in the far valley. Clean dark fertile soil ridges and low subtle green earth base in
the midground (leaving room for procedural grass waves to be rendered on top). Softly out-of-focus
dark green elongated leek/chive leaf silhouettes framing only the very bottom foreground edge. Calm
uncluttered twilight sky in the upper third for desktop icons. Cinematic atmospheric realism,
painterly depth, rich shadows, 16:9 widescreen.
Strictly NO people, NO animals, NO buildings, NO power lines, NO vehicles, NO text, NO numbers,
NO logos, NO watermarks, NO recognizable real-world landmarks.
```

### Candidate B (`b.webp`)

```text
Wide scenic view across a quiet hillside farm field at sunset twilight, strong warm amber-gold
backlight peeking over layered distant mountain ridges wrapped in delicate low mist. Neat dark
tilled soil furrows and gentle earthy terraces across the midground with understated muted green
ground cover (no tall dense grass in the middle, leaving space for animated grass). Soft bokeh
blurred slender green leaves gently framing the bottom left and bottom right foreground corners.
Serene open dusk sky transitioning from warm peach near the horizon to calm slate-indigo in the
upper third. High-detail cinematic realism, natural lighting, 16:9 widescreen.
Strictly NO people, NO houses, NO fences, NO utility poles, NO text, NO numbers, NO logos,
NO watermarks, NO real landmarks.
```

### Candidate C (`c.webp`)

```text
Wide atmospheric landscape of a quiet countryside field at late dusk just after sunset, soft
rose-gold glow along the horizon behind distant layered mountain peaks and thin silver valley mist.
Broad dark rich soil beds and neat field ridges stretching across the midground with subtle dark
moss-green base tones. Delicate out-of-focus foreground leek-leaf silhouettes along the very bottom
border. Spacious, peaceful deep indigo-violet evening sky with soft thin clouds in the upper third.
Cinematic painterly realism, rich tonal depth, 16:9 widescreen.
Strictly NO people, NO animals, NO buildings, NO roads, NO power lines, NO text, NO numbers,
NO logos, NO watermarks.
```
