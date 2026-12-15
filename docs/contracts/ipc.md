# 設定介面 ↔ 核心 IPC（草案 v0）

設定介面透過 Tauri `invoke` 呼叫核心 command，並監聽核心事件。命名：command 用 `snake_case` 動詞開頭，事件用 `領域://名稱`。

## Commands（介面 → 核心）

| Command | 參數 | 回傳 | 說明 |
| --- | --- | --- | --- |
| `list_providers` | — | `ProviderInfo[]` | 所有支援的資料源與其涵蓋市場、是否需要 Key、授權資訊（`LicenseInfo`：等級 A／B／C、是否需開戶、是否延遲、出處標示、條款連結、查證日期）、教學頁 ID |
| `recommend_providers` | `markets: Market[]` | `ProviderInfo[]` | 涵蓋所選市場的最少 Key 組合 |
| `save_api_key` | `provider: string, key: string` | `void` | 存進系統鑰匙圈或加密檔；之後介面再也拿不到原文 |
| `test_provider` | `provider: string` | `ProviderTestResult` | 連線成功與否、即時或延遲、可用標的數、剩餘額度 |
| `remove_api_key` | `provider: string` | `void` | |
| `search_assets` | `query: string` | `AssetInfo[]` | 跨資料源搜尋標的，含在地名稱 |
| `set_watchlist` | `assets: string[]` | `WatchProblem[]` | 標的以 `交易所:代號` 表示，例如 `TWSE:2330`。回傳無法串流的項目：`{ asset?, provider?, reason }`，`reason` 為 `no_provider`（沒有資料源負責該交易所）、代號格式錯誤訊息，或資料源拒絕的原因 |
| `list_themes` | — | `string[]` | 目前可套用的主題代號 |
| `apply_theme` | `themeId: string` | `void` | 所有螢幕換成該主題；不認得的代號回傳錯誤。`monitorId`（各螢幕不同主題）待 W09 |
| `get_wallpaper_state` | — | `{ themeId, params, pause }` | 桌布視窗載入時取得目前主題、最新視覺參數與暫停原因 |
| `get_bindings` / `set_bindings` | `themeId`、`Binding[]` | | 讀寫密碼本 |
| `set_boss_hotkey` | `accelerator: string` | `void` | |
| `app_info` | — | `{ version, os }` | 關於頁與錯誤回報用 |
| `get_power_state` | — | `{ fullscreenApp, onBattery, batterySaver }` | 全螢幕程式與電池狀態（F08） |
| `inspect_layer_pack` | `dir: string` | `ImportReport` | 圖層工坊：檢查資料夾中的圖層 PNG（契約 layer-pack §4）。回傳 `{ pack: LayerPack, problems: Problem[] }`；`Problem` 以 `code` 欄位區分（例如 `size_mismatch`、`background_not_opaque`），由介面翻成五語系訊息 |

## Events（核心 → 介面）

| 事件 | 內容 | 說明 |
| --- | --- | --- |
| `data://health` | `{ provider, state: "ok" \| "delayed" \| "down", quotaLeft? }` | 連線與額度狀態 |
| `data://quote` | `{ asset, price, changePct, volume, ts, delayed }`（`price` 為字串以保留精度） | 只送給設定介面與解碼小卡，**絕不**送進主題 |
| `app://freeze` | `{ on }` | 老闆鍵狀態 |
| `wallpaper://frame` | `{ t, params: Record<string, number>, events: string[] }` | 每秒一次，只送給桌布視窗；`params` 為 0..1，不含標的或價格 |
| `wallpaper://theme` | `{ themeId }` | 換主題時送給桌布視窗 |
| `wallpaper://pause` | `"fullscreen_app" \| "battery_saver" \| null` | 暫停原因改變時送出；`null` 代表恢復。主題執行環境（W07）收到後降頻或停止 |

## 桌布視窗與主題沙盒

桌布視窗（`wallpaper.html`）監聽以上事件，經 `packages/theme-runtime` 轉成 [theme-protocol](theme-protocol.md) 訊息，送進沙盒 iframe（`theme-frame.html?theme=<id>`）。主題所在的 iframe 沒有 `allow-same-origin`，並以 CSP `connect-src 'none'` 擋下網路與核心指令。`fullscreen_app` 時停止繪製，`battery_saver` 時降為 10 fps。

## 待決

- 型別定義的單一來源：由 Rust 以 `ts-rs` 或 `specta` 自動產生 TypeScript 型別（建議），或手寫同步。
