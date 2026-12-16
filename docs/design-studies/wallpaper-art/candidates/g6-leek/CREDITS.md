# G6 成熟韭菜（Allium tuberosum）— 階段 1 候選素材

本目錄為 **W08g 階段 1**（`WORK-2026-12-16-sprites.md`）生成的原創寫實植物去背素材，未使用任何外部照片或網路圖片作為輸入。

## 來源與後製流程
- **工具與模型**：Google Antigravity 內建 `image-generator`（`gemini-nano-banana-3`）
- **生成日期**：2026-12-16
- **後製步驟**：
  1. 以純洋紅 `#FF00FF` 去背，進行去溢色（despill）與 1px 防溢色邊緣微縮。
  2. 裁切至主體外框並以預乘安全 `LANCZOS` 縮放至高度 992 px，四邊各留 16 px 透明邊界（最終高度 **1024 px**）。
  3. 對所有 `alpha == 0` 透明像素進行 28 次 8 鄰域 RGB 邊緣擴色（straight alpha，非預乘），避免 GPU mipmap 縮放時產生黑邊或洋紅邊。
  4. 匯出為 sRGB 透明 WebP（`exact=True`、清除 EXIF、單張 ≤ 300 KB）。原始 PNG 母檔保留於本機 gitignored 之 `art-masters/g6-leek/`。

## 候選清單（2026-12-16 由 human 選定 3 款全數納入以增加多樣性）

| 候選 | 檔案 | 尺寸 | 檔案大小 | 姿態說明 |
| --- | --- | --- | --- | --- |
| A | `a.webp` | 959×1024 | 220.9 KB | 直立扇形叢生，葉尖自然向外微彎（**已選定**） |
| B | `b.webp` | 708×1024 | 178.1 KB | 較茂密且略微不對稱，葉片自然向右微傾（**已選定**） |
| C | `c.webp` | 951×1024 | 270.4 KB | 修長挺拔叢生，外側細葉優雅垂彎（**已選定**） |

- 自我檢查圖：`check.webp`（含純白、純黑、中灰背景，以及疊於 G2-B 真實農田底圖之 40 / 80 / 160 px 高度實測）。

## 提示詞範本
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
（A / B / C 三款各自使用不同的姿態描述。）

## 授權條款
[Google 服務條款](https://policies.google.com/terms) · [Antigravity 補充條款](https://antigravity.google/terms) · [生成式 AI 禁止使用政策](https://policies.google.com/terms/generative-ai/use-policy)
