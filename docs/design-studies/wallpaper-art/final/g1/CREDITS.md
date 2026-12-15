# G1 雨窗夜城定稿底圖 — 來源與授權紀錄（CREDITS）

- **檔案**：`rain-window-city.webp`（由 `human` 於 2026-12-15 選定自候選 `candidates/g1/a.webp`）
- **解析度**：3840×2160（16:9，WebP，已清除 EXIF/GPS 中繼資料）
- **建議道路消失點（供 W08d 引擎設定車流）**：`x = 0.61`、`y_from_bottom = 0.32`
- **產生工具與模型**：Google Antigravity 內建生圖代理（Nano Banana / `gemini-nano-banana-3`）
- **生成日期**：2026-12-15
- **後製步驟**：從原生 1344×756 輸出以 Python `Pillow 13.0.0`（`LANCZOS`）放大至 3840×2160，施加輕微銳化（`UnsharpMask(radius=1.2, percent=65, threshold=3)`）避免塗抹感，轉存為無中繼資料之 WebP（`quality=92, method=6`）。
- **工具使用條款連結**：
  - Google Generative AI Terms of Service: <https://policies.google.com/terms/generative-ai>
  - Gemini API Additional Terms of Service: <https://ai.google.dev/gemini-api/terms>
  - 條款是否允許隨開源專案再散布，由 `human` 確認。

## 完整 Prompt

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
