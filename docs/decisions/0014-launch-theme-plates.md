# 0014 隨專案散布韭菜田與水族箱的 AI 生成底圖

- 狀態：已採納
- 日期：2026-12-16
- 提出者：claude
- 核准：human（2026-12-16 於對話中核准）

## 背景

決策 0011 只涵蓋雨窗夜城的底圖，其他生成圖須個別核准。韭菜田與水族箱改用 human 選定的底圖，會隨開源專案與安裝檔散布。

兩張圖與 0011 使用相同的工具與模型（Google Antigravity 內建生圖，`gemini-nano-banana-3`），條款的閱讀結果見 0011，不是法律意見。

## 選項

1. 散布底圖：畫面品質高；須標明 AI 生成並附條款連結。
2. 只用程式繪製：沒有授權疑慮，但場景品質較差。

## 決定

採選項 1，範圍如下：

- `themes/leek-field/assets/field.webp`（G2-B）
- `themes/aquarium/assets/reef.webp`（G3-C）
- `themes/leek-field/assets/leek-a.webp`、`leek-b.webp`、`leek-c.webp`（W08g L1-A/B/C，human 於 2026-12-16 核准）
- `themes/aquarium/assets/fish-a.webp`、`fish-c.webp`（W08g F1-A/C，human 於 2026-12-16 核准）
- `themes/aquarium/assets/fish-b.webp`（W08g F1-B 藍綠光鰓魚 *Chromis viridis*，human 於 2026-12-17 核准）
- 星夜湖畔 `candidates/g4-starry-lake/c.webp`、螢光池 `candidates/g4-glow-pond/b.webp`、旅人 `candidates/g5/c.webp`（human 於 2026-12-17 指示做成內建主題）
- `themes/dusk-field/assets/plants-left.webp`、`plants-right.webp`（前景植物，human 於 2026-12-20 核准）
- `themes/starry-lake/assets/boat.webp`（以文字重新生成的小船，human 於 2026-12-20 核准）
- 由已核准底圖重畫、修整或補畫的版本：`aquarium` 與 `deep-reef` 的 `reef.webp`、`traveller` 的 `hill.webp` 與 `traveller.webp`、`starry-lake` 的 `lake-plate.webp`、`glow-pond` 的 `pond.webp`（human 於 2026-12-20 核准）

由上述底圖拆出的圖層一併適用。其他候選圖不在範圍內。

## 影響

- 兩個主題的 `CREDITS.md` 標明 AI 生成、模型、日期、prompt 與條款連結。
- （候選圖的要求已由決策 0015 取代）儲存庫目前是私有的。轉為公開之前，`docs/design-studies/wallpaper-art/candidates/` 內沒有核准的候選圖要移除或另外核准，並一併處理 git 歷史。
