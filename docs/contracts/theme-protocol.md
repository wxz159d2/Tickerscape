# 主題訊息協定（草案 v0）

核心經由 `packages/theme-runtime` 以 `postMessage` 把訊息送進主題的沙盒 iframe。方向為**單向為主**：主題只能回報 `ready` 與 `perf`。

## 核心 → 主題

```ts
type HostMessage =
  | { type: "init"; protocol: 0; locale: Locale; params: Record<string, number>; fps: number }
  | { type: "params"; t: number; params: Record<string, number> }   // 每個值 0..1，已平滑
  | { type: "event"; t: number; name: string; intensity: number }   // 例如 "sickle_cut"、"fireworks"
  | { type: "freeze"; on: boolean }                                 // 老闆鍵：true 時 100ms 內停在無暗號畫面
  | { type: "fps"; target: number }                                 // 降頻或恢復
  | { type: "session"; state: "pre" | "open" | "post" | "closed" }  // 市場時段，供日夜等氛圍
  | { type: "quality"; level: "auto" | "low" | "medium" | "high" }  // 使用者選的畫質；沒收到視為 auto

type Locale = "zh-TW" | "zh-CN" | "en" | "ja" | "ko";
```

## 主題 → 核心

```ts
type ThemeMessage =
  | { type: "ready"; protocol: 0 }
  | { type: "perf"; fps: number; frameMs: number }
```

## 規則

- `params` 的鍵必須是主題 `manifest.json` 宣告過的視覺參數名稱；未宣告的鍵由 runtime 丟棄。
- 訊息中**不會**出現 API Key、標的代號、價格、使用者設定。
- `t` 為毫秒時間戳，供主題做插值。
- 待決：`params` 的推送頻率（暫定每秒 1 次，由主題自行插值到影格率）。

## 內建 `layered-scene` 專用圖層包訊息

僅限桌布視窗（`wallpaper.html`）對內建 `layered-scene` 的沙盒 iframe 傳遞已儲存的圖層包，第三方主題不會收到此訊息：

```ts
type LayerPackHostMessage = {
  type: "tickerscape:layer-pack";
  payload: ActiveLayerPack; // { pack: LayerPack, files: Record<string, string> }
};
```

- **內容**：僅含 `layers.json` 結構與檔名對應之 PNG `data:image/png;base64,...` URI，**不得**包含本機資料夾路徑、使用者資訊或任何行情資料。
- **送出時機**：於 iframe 載入完成後、`layered-scene` 回報 `ready` 之前送出。`layered-scene` 必須驗證 `event.source === window.parent` 並於圖層解碼縮放完成後才回報 `ready`；解碼失敗時不回報 `ready`，桌布視窗保留前一個主題。
