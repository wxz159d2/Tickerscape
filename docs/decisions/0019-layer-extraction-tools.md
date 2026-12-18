# 0019 主題圖層拆解與前景色還原工具鏈（僅限製作期）

- 狀態：已採納
- 日期：2026-12-18
- 提出者：antigravity
- 核准：human

## 背景

動態主題若將前景（如山坡、人物、垂柳、松樹）與背景留在同一張底圖並以二值遮罩切換前後層，半透明水彩邊緣與細草莖會混入原本天空或背景的顏色；當行情大跌轉暗或雲海覆蓋後方時，邊緣會留下明顯的淡色殘邊與階梯感，且無法單靠著色器補救。

依 AGENTS.md 第 7 節，引入任何第三方工具或相依套件前，須確認授權與本專案核心授權 Apache-2.0 相容（決策 0015）並記錄於決策文件。

## 選項

1. **僅用簡易二值去背／著色器壓色**：無額外工具，但細草莖會被侵蝕掉、邊緣殘留原背景色，已於 `traveller` 實測失敗。
2. **採用開源分割＋Alpha Matting＋前景色還原工具鏈（僅製作期使用，不進安裝包）**：
   - **BiRefNet**（授權：MIT，與 Apache-2.0 相容）：高精度前景分割。
   - **SAM 2**（授權：Apache-2.0，與 Apache-2.0 相容）：互動式物件／區域輪廓分割。
   - **PyMatting**（授權：MIT，與 Apache-2.0 相容）：Closed-Form / KNN Alpha Matting 與多層級前景色還原（`estimate_foreground_ml`）。
   - **本專案驗證腳本**（`scripts/check-cutout-edges.py`，僅用 Python 標準函式庫 + Pillow + NumPy）：於 PR 前自動量測透明圖層邊緣殘色，不打包進應用程式。

## 決定

採用選項 2，限定上述工具**僅於美術資產製作階段於開發環境本機執行**，不加入 `Cargo.toml`、`package.json` 或任何安裝包產物中：
- 所有第三方工具皆為 MIT 或 Apache-2.0 授權，與本專案 Apache-2.0 核心完全相容。
- 製作完成的獨立 RGBA 圖層（如 `hill.webp`、`traveller.webp`、`foreground.webp`）須經三底色（洋紅、純黑、大跌藍灰）100% 放大檢查及 `scripts/check-cutout-edges.py` 邊緣色差驗證，並依決策 0011 經 `human` 核准後方可合併散布。

## 影響

- 新增製作規範：[docs/conventions/layer-extraction.md](../conventions/layer-extraction.md)。
- 新增開發期邊緣驗證腳本：[scripts/check-cutout-edges.py](../../scripts/check-cutout-edges.py)（不納入桌面端或官網建置產物）。
- 後續拆層主題（`traveller`、`glow-pond`、`starry-lake` 等）皆依此流程製作與驗收。
