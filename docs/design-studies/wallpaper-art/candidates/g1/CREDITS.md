# G1 雨窗夜城底圖候選 — 來源與授權紀錄（CREDITS）

> 條款提醒：以下圖片皆由 AI 生圖模型原創生成（未使用參考作品當輸入、無真實地標、無人物、無文字與 Logo）。該工具輸出內容是否允許隨開源專案再散布，待 `human` 確認條款後決定。

## 共通資訊

- **產生工具與模型**：Google Antigravity 內建生圖代理（Nano Banana / `gemini-nano-banana-3`）
- **生成日期**：2026-12-15
- **工具使用條款連結**：
  - Google Generative AI Terms of Service: <https://policies.google.com/terms/generative-ai>
  - Gemini API Additional Terms of Service: <https://ai.google.dev/gemini-api/terms>
- **共通後製步驟**：
  1. 模型原生輸出為 16:9 JPEG（1344×756）。
  2. 使用 Python `Pillow 13.0.0`（`Image.Resampling.LANCZOS`）縮放至長邊 1920（1920×1080），轉存為無中繼資料（EXIF/GPS 已清除）之 WebP（`quality=90, method=6`），每張皆低於 600 KB。
  3. 自我檢查：以無頭 Edge（Windows、WebGL2、`1920×1080`）載入 `docs/design-studies/wallpaper-art/index.html?scene=rain&bare`，透過 `setPlate` 換入各候選底圖、於道路消失點雙擊加上車流、以 `fastForward(4)` 推進雨滴與車流，並分別截取 **大跌**、**平盤**、**大漲** 三張預覽圖（轉存為 `previews/` 下之 WebP，`quality=86`）。
- **備註**：本批為供 `human` 挑選的 1920×1080 候選版本；定稿後依任務單視需要再以無塗抹感方式放大或重算 3840×2160 放進主題資料夾。

---

## 候選總覽與自我檢查截圖

| 候選 | 風格特點 | 檔案大小 | 道路消失點 (X, Y↑) | 大跌 | 平盤 | 大漲 |
| --- | --- | --- | --- | --- | --- | --- |
| [a.webp](a.webp) | 寬闊都會大道、中低層＋高樓交錯、粉／青／紫垂直光條 | 329.4 KB | (0.61, 0.32) | [a-down](previews/a-down.webp) | [a-flat](previews/a-flat.webp) | [a-up](previews/a-up.webp) |
| [b.webp](b.webp) | 階梯式深色水泥大樓峽谷、上方天空留白最寬敞 | 254.9 KB | (0.55, 0.29) | [b-down](previews/b-down.webp) | [b-flat](previews/b-flat.webp) | [b-up](previews/b-up.webp) |
| [c.webp](c.webp) | 現代玻璃鋼骨金融大道、細緻格狀窗燈與紫青邊條 | 352.2 KB | (0.505, 0.29) | [c-down](previews/c-down.webp) | [c-flat](previews/c-flat.webp) | [c-up](previews/c-up.webp) |

---

## 各候選完整 Prompt

### Candidate A (`a.webp`)

- **工具／模型**：Google Antigravity `image-generator`（Nano Banana / `gemini-nano-banana-3`）
- **日期**：2026-12-15
- **完整 Prompt**：

```text
Wide establishing view down a long city avenue at night after rain, one-point perspective,
vanishing point slightly right of center (around 55% from left, 38% from bottom). Dense fictional
high-rises on both sides with hundreds of small separate lit windows in varied warm and cool tones
against dark facades. A few plain vertical neon light bars in pink, cyan and violet, with no
lettering. Empty wet asphalt reflecting the lights. Neutral indigo night sky with soft layered
clouds, calm upper third. Everything in sharp focus, deep shadows, rich detail, cinematic realism,
16:9 aspect ratio.
Strictly NO people, NO cars, NO headlights, NO text, NO numbers, NO logos, NO signs with writing,
NO rain drops, NO fog, NO bokeh, NO blur, NO lens flare, NO recognizable real-world landmarks.
```

### Candidate B (`b.webp`)

- **工具／模型**：Google Antigravity `image-generator`（Nano Banana / `gemini-nano-banana-3`）
- **日期**：2026-12-15
- **完整 Prompt**：

```text
Wide establishing view down a dense fictional metropolitan avenue at night after rain, one-point
perspective, vanishing point slightly right of center (around 56% from left, 37% from bottom).
Tall stepped dark-concrete residential and commercial towers lining both sides with hundreds of
tiny separate glowing windows in warm amber, soft white, and pale cyan against dark shadowy
facades. Minimal plain vertical neon light strips in magenta, cyan, and violet with zero text or
symbols. Wide empty wet asphalt road with crisp mirror-like reflections of the building lights.
Calm neutral indigo night sky with subtle layered clouds occupying a clean, uncluttered upper
third. Everything in razor-sharp focus, deep shadows, cinematic architectural realism, 16:9 aspect
ratio.
Strictly NO people, NO cars, NO vehicles, NO text, NO numbers, NO logos, NO signage with writing,
NO rain, NO mist or fog, NO bokeh, NO blur, NO lens flare, NO real-world landmarks.
```

### Candidate C (`c.webp`)

- **工具／模型**：Google Antigravity `image-generator`（Nano Banana / `gemini-nano-banana-3`）
- **日期**：2026-12-15
- **完整 Prompt**：

```text
Wide establishing view down a sleek modern fictional financial district boulevard at night after
rain, one-point perspective, vanishing point slightly right of center (around 54% from left, 40%
from bottom). Geometric dark glass-and-steel skyscrapers receding into the distance on both sides,
dotted with hundreds of small distinct lit office and apartment windows in varied warm gold,
neutral white, and cool teal tones against dark facades. A few clean vertical abstract neon accent
bars in cyan, violet, and soft pink, with no text or graphics. Completely empty wet dark asphalt
street reflecting the colored lights cleanly. Neutral deep indigo night sky with gentle layered
clouds, spacious calm upper third. Everything in sharp focus from foreground to horizon, deep
shadows, high architectural detail, cinematic realism, 16:9 aspect ratio.
Strictly NO people, NO cars, NO traffic lights, NO text, NO numbers, NO logos, NO readable signs,
NO rain, NO fog, NO blur, NO bokeh, NO lens flare, NO real-world buildings.
```
