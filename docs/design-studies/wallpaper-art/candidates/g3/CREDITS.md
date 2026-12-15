# G3 深海礁岩候選構圖 — 來源與授權紀錄（CREDITS）

> 條款提醒：以下圖片皆由 AI 生圖模型原創生成（無魚群、無氣泡、無光束、無人物、無文字與 Logo，魚群、光束與氣泡由即時引擎繪製）。選定候選後再依 `docs/contracts/layer-pack.md` 拆成 `00-background`、`10-far`、`20-mid`、`40-near` 圖層包。該工具輸出內容是否允許隨開源專案再散布，待 `human` 確認條款後決定。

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
| [a.webp](a.webp) | 深海峽谷礁岩、琥珀與赤陶色珊瑚台地、深藍綠純淨上半水域 | 1920×1080 · 160.1 KB |
| [b.webp](b.webp) | 火山深藍礁脊、層次分明的遠景岩壁剪影與低調海扇珊瑚 | 1920×1080 · 185.9 KB |
| [c.webp](c.webp) | **（human 已選定）**環形深海礁盆、遠景礁拱剪影、腦紋珊瑚與前景海草岩塊 | 1920×1080 · 205.8 KB |

## 各候選完整 Prompt

### Candidate A (`a.webp`)

```text
Wide atmospheric underwater view of a tranquil deep-sea coral reef canyon. Smooth deep-teal to
abyssal midnight-blue open ocean water gradient from top to bottom (NO sunbeams, NO god rays,
NO light shafts, NO fish, NO bubbles — the real-time engine will render fish, light beams, and
bubbles). Distant dark reef rock silhouettes fading softly into the deep blue haze in the far
background. Rich textured natural coral formations in muted warm amber, dusty terracotta, and deep
sea-green across the lower midground reef shelf. Softly out-of-focus dark kelp silhouettes and
rocky reef ledges framing the bottom foreground corners. Calm, spacious open dark-teal water in
the upper half for desktop icons. Cinematic underwater photography realism, 16:9 widescreen.
Strictly NO fish, NO sea creatures, NO divers, NO light rays/god rays, NO bubbles, NO text,
NO logos, NO watermarks.
```

### Candidate B (`b.webp`)

```text
Wide cinematic underwater seascape of a deep volcanic reef ridge. Clean gradient of deep
sapphire-teal water darkening smoothly toward the depths, completely open and calm in the upper
half (NO light rays, NO caustics, NO bubbles, NO fish). Layered distant underwater cliff
silhouettes in deep navy-blue haze. Detailed midground reef terrace with natural branching corals,
sea fans, and rocky outcrops in understated natural tones. Softly blurred foreground kelp fronds
and dark reef stones along the bottom border. Crisp atmospheric depth, natural underwater lighting,
16:9 widescreen.
Strictly NO fish, NO jellyfish, NO turtles, NO bubbles, NO sunbeams, NO text, NO logos,
NO watermarks.
```

### Candidate C (`c.webp`)

```text
Wide serene underwater view looking into a deep ocean reef basin. Smooth, clean turquoise-to-deep-
indigo water gradient with a spacious uncluttered upper third (NO sun shafts, NO bubbles, NO fish).
Faint distant reef arch and rock ridge silhouettes in the far background. Sculpted coral reef
garden with brain coral, sea fans, and natural marine rock across the lower midground. Soft
out-of-focus foreground sea grass and dark boulders anchoring the bottom left and right edges.
Cinematic underwater realism, rich deep shadows, 16:9 widescreen.
Strictly NO fish, NO animals, NO divers, NO bubbles, NO light beams, NO text, NO logos,
NO watermarks.
```
