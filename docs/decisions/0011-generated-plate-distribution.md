# 0011 隨專案散布 AI 生成的雨窗夜城底圖

- 狀態：已採納
- 日期：2026-12-15
- 提出者：claude
- 核准：human（2026-12-15 於對話中核准）

## 背景

`city-night` 主題的街景由 Google Antigravity 內建生圖（`gemini-nano-banana-3`）產生，會隨開源專案與安裝檔散布，需要確認是否接受。

claude 於 2026-12-15 讀了 [Google 服務條款](https://policies.google.com/terms)的相關段落與 [Antigravity 附加條款](https://antigravity.google/terms)，以下是閱讀結果，不是法律意見：

- Google 表示不主張擁有使用者以其服務生成的原創內容；沒看到禁止隨開源專案散布的條文。
- 不得讓人誤以為生成內容是真人創作。
- 不得以生成內容開發機器學習模型或相關 AI 技術。

## 選項

1. 散布底圖：畫面品質高；須標明 AI 生成並附條款連結。
2. 只用程式繪製：沒有授權疑慮，但街景品質明顯較差。

## 決定

採選項 1，範圍是 `themes/city-night/assets/city.webp` 與由它算出的 `sky-mask.webp`。其他生成圖仍須由 `human` 個別選定與核准。

## 影響

- `themes/city-night/CREDITS.md` 標明 AI 生成、模型、日期、prompt 與條款連結。
- 之後採用的生成圖比照辦理。
