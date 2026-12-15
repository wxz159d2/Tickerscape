# 設定介面 ↔ 核心 IPC（草案 v0）

設定介面透過 Tauri `invoke` 呼叫核心 command，並監聽核心事件。命名：command 用 `snake_case` 動詞開頭，事件用 `領域://名稱`。

## Commands（介面 → 核心）

| Command | 參數 | 回傳 | 說明 |
| --- | --- | --- | --- |
| `list_providers` | — | `ProviderInfo[]` | 所有支援的資料源與其涵蓋市場、是否需要 Key、授權資訊（`LicenseInfo`：等級 A／B／C、是否需開戶、是否延遲、出處標示、條款連結、查證日期）、教學頁 ID；`hasKey` 表示是否已存 Key（不含內容） |
| `recommend_providers` | `markets: Market[]` | `ProviderInfo[]` | 涵蓋所選市場的最少 Key 組合 |
| `save_api_key` | `provider: string, key: string` | `ProviderTestResult` | 先用這把 Key 測試連線，**只有結果為 `ok` 才存進系統鑰匙圈**，並取代舊的 Key；其他結果不存，舊的 Key 不受影響。存入後立即重新串流相關標的。之後介面再也拿不到原文。錯誤代碼見下方 |
| `test_provider` | `provider: string` | `ProviderTestResult` | 用已存的 Key 測試。需要 Key 而尚未儲存時回傳 `invalidKey`。連線成功與否、即時或延遲、可用標的數、剩餘額度 |
| `remove_api_key` | `provider: string` | `void` | 從系統鑰匙圈刪除，並停止相關標的的串流；沒有存過也視為成功 |
| `search_assets` | `query: string` | `AssetInfo[]` | 跨資料源搜尋標的，含在地名稱。各資料源的結果輪流排列，最相符的在前 |
| `get_watchlist` | — | `string[]` | 已存檔的追蹤清單；第一次啟動時為空 |
| `set_watchlist` | `assets: string[]` | `WatchProblem[]` | 取代並存檔整份清單，重複的代號會去掉。標的以 `交易所:代號` 表示，例如 `TWSE:2330`。回傳無法串流的項目，見下方「追蹤清單的問題代碼」。存檔失敗時回傳錯誤，但新清單在本次執行仍然生效 |
| `list_themes` | — | `string[]` | 目前可套用的主題代號 |
| `apply_theme` | `themeId: string` | `void` | 所有螢幕換成該主題並存檔；不認得的代號回傳錯誤。桌布未開啟時只會記住選擇。`monitorId`（各螢幕不同主題）待 W09 |
| `set_wallpaper_enabled` | `enabled: boolean` | `void` | 在所有螢幕開啟或關閉動態桌布並存檔，下次啟動會還原。目前只支援 Windows，其他平台回傳錯誤 `unsupported_platform` |
| `get_wallpaper_state` | — | `{ enabled, themeId, params, pause }` | `enabled` 為桌布視窗是否開啟。桌布視窗載入時與設定介面都用它取得目前狀態 |
| `get_bindings` / `set_bindings` | `themeId`、`Binding[]` | | 讀寫密碼本 |
| `set_boss_hotkey` | `accelerator: string` | `void` | |
| `app_info` | — | `{ version, os }` | 關於頁與錯誤回報用 |
| `get_power_state` | — | `{ fullscreenApp, onBattery, batterySaver }` | 全螢幕程式與電池狀態（F08） |
| `inspect_layer_pack` | `dir: string` | `ImportReport` | 圖層工坊：檢查資料夾中的圖層 PNG（契約 layer-pack §4）。回傳 `{ pack: LayerPack, problems: Problem[] }`；`Problem` 以 `code` 欄位區分（例如 `size_mismatch`、`background_not_opaque`），由介面翻成五語系訊息 |

### API Key 指令的錯誤代碼

`save_api_key`、`remove_api_key`、`test_provider` 失敗時以字串回傳錯誤。下列固定代碼由介面翻譯；其他字串是英文技術細節，只供回報錯誤。錯誤與日誌都不含 Key。

| 代碼 | 意思 |
| --- | --- |
| `key_not_needed` | 這個資料源不需要 Key |
| `empty_key` | 沒有輸入內容 |
| `keychain_unavailable` | 系統鑰匙圈拒絕存取或無法使用；Key 沒有存成其他形式 |

### 追蹤清單的問題代碼

`WatchProblem` 為 `{ asset: string | null, provider: string | null, reason, detail: string | null }`。介面依 `reason` 顯示五語系訊息；`detail` 是英文技術細節，只供回報錯誤。

| `reason` | 意思 | 是否仍存進清單 |
| --- | --- | --- |
| `invalid_id` | 不是 `交易所:代號` 格式 | 否 |
| `unknown_asset` | 資料源沒有這個標的 | 否 |
| `no_provider` | 還沒有資料源負責該交易所 | 是 |
| `key_missing` | 資料源需要 Key 但尚未儲存（看 `provider`）。存入 Key 後自動開始串流 | 是 |
| `rate_limited`、`network`、`rejected` | 資料源拒絕或連不上（看 `provider`） | 是 |

資料源無法確認標的是否存在時（例如離線，或 Shioaji），視為存在並照常訂閱。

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
