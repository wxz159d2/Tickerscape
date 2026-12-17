# G7 小型群游珊瑚礁魚 — 階段 1 候選素材

本目錄為 **W08g 階段 1**（`WORK-2026-12-16-sprites.md`）生成的原創寫實魚類正側面去背素材，未使用任何外部照片或網路圖片作為輸入。

## 來源與後製流程
- **工具與模型**：Google Antigravity 內建 `image-generator`（`gemini-nano-banana-3`）
- **生成日期**：2026-12-16
- **去背底色**：
  - `a.webp`（*Caesio teres*）、`b.webp`（*Chromis viridis*）：純洋紅 `#FF00FF`
  - `c.webp`（*Pseudanthias squamipinnis*）：純綠 `#00FF00`（避免與橘粉色魚體與魚鰭撞色）
- **後製步驟**：
  1. 依底色（`a` 用 `#FF00FF`、`c` 用 `#00FF00`）去背，進行完整去溢色（despill）與 1px 防溢色邊緣微縮。
  2. 裁切至主體外框並以預乘安全 `LANCZOS` 縮放至寬度 992 px，四邊各留 16 px 透明邊界（最終長度 **1024 px**）。
  3. 對所有 `alpha == 0` 透明像素進行 28 次 8 鄰域 RGB 邊緣擴色（straight alpha，非預乘），避免 GPU mipmap 縮放時產生黑邊或色溢邊。
  4. 匯出為 sRGB 透明 WebP（`exact=True`、清除 EXIF、單張 ≤ 300 KB）。原始 PNG 母檔保留於本機 gitignored 之 `art-masters/g7-fish/`。

## 候選清單（2026-12-16 由 human 選定 3 款全數納入以增加多樣性）

| 候選 | 物種 | 檔案 | 尺寸 | 檔案大小 | 狀態 |
| --- | --- | --- | --- | --- | --- |
| A | 黃背烏尾鮗（*Caesio teres*） | `a.webp` | 1024×420 | 112.7 KB | **已由 human 選定（2026-12-16）** |
| B | 藍綠光鰓魚（*Chromis viridis*） | `b.webp` | 1024×571 | 127.3 KB | **已由 human 核准散布（2026-12-17，決策 0014）** |
| C | 橘紅花鱸（*Pseudanthias squamipinnis*） | `c.webp` | 1024×503 | 112.7 KB | **已由 human 選定（2026-12-16）** |

- 自我檢查圖：`check.webp`（含純白、純黑、中灰背景，以及疊於 G3-C 真實珊瑚礁底圖之 40 / 90 / 180 px 長度實測）。

## 提示詞範本
```text
Photorealistic scientific side profile of one single <SPECIES>, exact lateral view, head facing
right, body perfectly straight and horizontal, entire fish visible with generous empty margin on every side.
Accurate anatomy, dorsal, anal and tail fins naturally spread with clean edges, pectoral fin close
to the body, detailed eye, gill cover and fine scales. Soft even neutral studio light, natural
colors, sharp focus from head to tail. Isolated on a perfectly flat solid magenta background,
hex #FF00FF (or pure green #00FF00 for Pseudanthias squamipinnis). No water, no bubbles, no caustics,
no shadow, no blue tint, no perspective, no bent body, no second fish, no text, no watermark.
```

## 授權條款
[Google 服務條款](https://policies.google.com/terms) · [Antigravity 補充條款](https://antigravity.google/terms) · [生成式 AI 禁止使用政策](https://policies.google.com/terms/generative-ai/use-policy)
