# 設定介面 ↔ 核心 IPC（草案 v0）

設定介面透過 Tauri `invoke` 呼叫核心 command，並監聽核心事件。命名：command 用 `snake_case` 動詞開頭，事件用 `領域://名稱`。

## Commands（介面 → 核心）

| Command | 參數 | 回傳 | 說明 |
| --- | --- | --- | --- |
| `list_providers` | — | `ProviderInfo[]` | 所有支援的資料源與其涵蓋市場、是否需要 Key、授權資訊（`LicenseInfo`：等級 A／B／C、是否需開戶、是否延遲、出處標示、條款連結、查證日期）、教學頁 ID；`hasKey` 表示是否已存 Key（不含內容）；`needsSecret` 表示 Key 還附帶一組 Secret，要多一個輸入欄 |
| `recommend_providers` | `markets: Market[]` | `ProviderInfo[]` | 涵蓋所選市場的最少 Key 組合 |
| `save_api_key` | `provider: string, key: string, secret?: string` | `ProviderTestResult` | 先用這把 Key 測試連線，**只有結果為 `ok` 才存進系統鑰匙圈**，並取代舊的 Key；其他結果不存，舊的 Key 不受影響。存入後立即重新串流相關標的。之後介面再也拿不到原文。`needsSecret` 的資料源必須附 `secret`。永豐第一次啟動服務可能要數十秒，介面要顯示等待狀態。錯誤代碼見下方 |
| `get_shioaji_service` | — | `ShioajiServiceState` | 永豐本機服務的狀態，見下方「永豐本機服務」 |
| `install_shioaji_service` | — | `ShioajiServiceState` | 從永豐官方 GitHub 下載並核對後安裝，完成後自動開始串流台股。**呼叫前介面必須顯示來源網址與大小，並取得使用者同意** |
| `remove_shioaji_service` | — | `ShioajiServiceState` | 停止並刪除永豐程式；已存的 Key 不受影響 |
| `test_provider` | `provider: string` | `ProviderTestResult` | 用已存的 Key 測試。需要 Key 而尚未儲存時回傳 `invalidKey`。連線成功與否、即時或延遲、可用標的數、剩餘額度 |
| `remove_api_key` | `provider: string` | `void` | 從系統鑰匙圈刪除，並停止相關標的的串流；沒有存過也視為成功 |
| `search_assets` | `query: string` | `AssetInfo[]` | 跨資料源搜尋標的，含在地名稱。各資料源的結果輪流排列，最相符的在前 |
| `get_watchlist` | — | `string[]` | 已存檔的追蹤清單；第一次啟動時為空 |
| `set_watchlist` | `assets: string[]` | `WatchProblem[]` | 取代並存檔整份清單，重複的代號會去掉。標的以 `交易所:代號` 表示，例如 `TWSE:2330`。回傳無法串流的項目，見下方「追蹤清單的問題代碼」。存檔失敗時回傳錯誤，但新清單在本次執行仍然生效 |
| `get_scene_source` | — | `Scene` | 目前推動畫面的來源 `{ source: "ambient" \| "market", mood: "wander" \| "serene" \| "sunny" \| "lively" \| "misty" }`（決策 0024）。沒選過時，有追蹤清單為 `market`，否則為 `ambient` |
| `set_scene_source` | `scene: Scene` | `WatchProblem[]` | 存檔並立即套用。`ambient` 會關閉所有行情連線，追蹤清單仍保留；`market` 開始串流已存檔的清單，回傳無法串流的項目 |
| `get_volume_statuses` | — | `Record<string, VolumeStatusInfo>` | 回傳目前追蹤清單各標的的量能狀態（決策 0023）：`{ state: "no_data" }`、`{ state: "warming_up", isTicks }`、`{ state: "thin", isTicks }` 或 `{ state: "ready", multiple, isTicks }`。只供設定介面顯示，**絕不**送進主題 |
| `list_themes` | — | `string[]` | 目前可套用的主題代號 |
| `apply_theme` | `themeId: string` | `void` | 所有螢幕換成該主題並存檔；不認得的代號回傳錯誤。桌布未開啟時只會記住選擇。`monitorId`（各螢幕不同主題）待 W09 |
| `set_wallpaper_enabled` | `enabled: boolean` | `void` | 在所有螢幕開啟或關閉動態桌布並存檔，下次啟動會還原。目前只支援 Windows，其他平台回傳錯誤 `unsupported_platform` |
| `get_wallpaper_state` | — | `{ enabled, themeId, params, pause, frozen, previewExpiresAt }` | `enabled` 為桌布視窗是否開啟、`frozen` 為目前是否處於靜止狀態、`previewExpiresAt` 為暫時預覽狀態到期時間（Unix 毫秒，未啟用時為 `null`）。桌布視窗載入時與設定介面都用它取得目前狀態 |
| `set_wallpaper_preview` | `params: Record<string, number> \| null, durationSecs?: number, event?: string \| null` | `{ expiresAt: number \| null }` | 將預覽頁所選狀態暫時套用到實際桌布以便比對（數值夾緊於 0..1，僅保留當前主題宣告的參數，可選觸發一次 `event`）。預設維持 180 秒（範圍 10..600 秒），到期自動恢復實際行情；傳入 `params: null` 或切換主題時立即恢復 |
| `get_rotation` | — | `ThemeRotation` | 讀取自動換主題設定 `{ mode: "off" \| "sequential" \| "random", intervalMinutes, themes: string[] }`。`themes` 為參與輪播的主題代號（依序），少於兩個時不換 |
| `set_rotation` | `rotation: ThemeRotation` | `ThemeRotation` | 存檔並從現在重新計時。不認得的代號與 `layered-scene` 會被去掉、重複的只留一個，`intervalMinutes` 夾緊於 1..1440；回傳實際存下的值。核心每到間隔就換主題（`sequential` 依清單下一個，`random` 隨機挑另一個），只計算桌布實際顯示的時間：桌布關閉、靜止、所有螢幕都停止繪製（`fullscreen_app`、`covered`、`locked`）或預覽中時不計時。手動 `apply_theme` 也會重新計時 |
| `get_bindings` / `set_bindings` | `themeId`、`Binding[]` | | 讀寫密碼本；單一主題的映射損壞時忽略該主題並回退至預設值，不影響其他設定 |
| `reset_bindings` | `themeId: string` | `Binding[]` | 清除該主題的自訂映射並還原為內建預設值（`bindings.default.json`），若為當前主題則立即更新桌布，回傳還原後的預設映射 |
| `get_boss_hotkey` | — | `{ accelerator: string \| null, frozen: boolean, conflict: boolean }` | 讀取目前設定的全域靜止快捷鍵、靜止狀態，以及啟動註冊時是否與其他程式衝突 |
| `set_boss_hotkey` | `accelerator: string` | `void` | 註冊並存檔全域靜止快捷鍵（空字串表示停用）；失敗時回傳固定代碼 `invalid_hotkey`、`hotkey_conflict` 或 `hotkey_unavailable`，既有快捷鍵維持不變 |
| `set_boss_hotkey_suspended` | `suspended: boolean` | `void` | 錄製新快捷鍵期間暫時停用／恢復兩個已註冊的全域快捷鍵（不修改設定檔），避免按下既有快捷鍵時被系統攔截 |
| `get_peek_hotkey` | — | `{ accelerator: string \| null, conflict: boolean }` | 讀取解碼小卡的全域快捷鍵，預設 `Ctrl+Alt+Shift+F10` |
| `set_peek_hotkey` | `accelerator: string` | `void` | 同 `set_boss_hotkey`，改的是解碼小卡的快捷鍵；和靜止快捷鍵相同時回傳 `hotkey_conflict` |
| `get_peek` | — | `PeekCard` | **只有解碼小卡視窗能呼叫。** 回傳 `{ source, locale, rows: { asset, price: string \| null, changePct: number \| null, delayed, closed }[], more }`；最多 10 列，`more` 是放不下的檔數。「自然變化」模式時 `rows` 為空 |
| `show_peek` | — | `void` | 顯示解碼小卡約 8 秒，供設定畫面試用；靜止狀態時不顯示 |
| `get_autostart` | — | `boolean` | 登入時是否自動啟動，以作業系統目前的狀態為準（含使用者在工作管理員關掉的情形） |
| `set_autostart` | `enabled: boolean` | `void` | 寫入或移除目前使用者的啟動項目，不需要系統管理員權限。自動啟動時帶 `--background`，不開設定視窗 |
| `set_freeze` | `on: boolean` | `void` | 切換桌布與解碼小卡的靜止狀態，並立即對所有視窗送出 `app://freeze` 事件 |
| `get_locale` | — | `string \| null` | 讀取已儲存的介面語系；尚未設定時為 `null`，由介面自行偵測系統語系 |
| `set_locale` | `locale: string` | `void` | 儲存介面語系並同步更新系統匣選單與提示文字（字串來自 `locales/*/common.json`） |
| `set_quality` | `quality: "auto" \| "low" \| "medium" \| "high"` | `void` | 存檔並立即套用桌布畫質，預設 `auto`。目前的值在 `get_wallpaper_state` 的 `quality` |
| `app_info` | — | `{ version, os }` | 關於頁與錯誤回報用 |
| `get_health` | — | `DataHealthEvent[]` | 取得目前各資料源的連線狀態快照（`ok`／`delayed`／`down`），供設定介面開啟時初始化顯示，之後再搭配 `data://health` 更新 |
| `get_power_state` | — | `{ fullscreenApp, onBattery, batterySaver, locked }` | 全螢幕程式、電池與鎖定狀態（F08） |
| `inspect_layer_pack` | `dir: string` | `ImportReport` | 圖層工坊：檢查資料夾中的圖層 PNG（契約 layer-pack §4）。回傳 `{ pack: LayerPack, problems: Problem[] }`；`Problem` 以 `code` 欄位區分（例如 `size_mismatch`、`background_not_opaque`），由介面翻成五語系訊息 |
| `apply_layer_pack` | `dir: string` | `ImportReport` | 圖層工坊：重跑 `inspect_layer_pack` 驗證；無問題時將 `layers.json` 與對應 PNG 複製進應用程式資料目錄、切換主題為 `layered-scene` 並寫入設定檔（重啟後保留）。有問題時不儲存亦不切換，直接回傳 `problems` |
| `get_active_layer_pack` | — | `ActiveLayerPack \| null` | 供桌布視窗載入已儲存的圖層包 `{ pack: LayerPack, files: Record<string, string> }`（`files` 為檔名對應 PNG `data:` URI），再經 `postMessage` 送入沙盒 iframe；尚未儲存時為 `null` |

### API Key 指令的錯誤代碼

`save_api_key`、`remove_api_key`、`test_provider` 失敗時以字串回傳錯誤。下列固定代碼由介面翻譯；其他字串是英文技術細節，只供回報錯誤。錯誤與日誌都不含 Key。

| 代碼 | 意思 |
| --- | --- |
| `key_not_needed` | 這個資料源不需要 Key |
| `empty_key` | 沒有輸入內容，或缺少必要的 Secret |
| `keychain_unavailable` | 系統鑰匙圈拒絕存取或無法使用；Key 沒有存成其他形式 |

### 追蹤清單的問題代碼

`WatchProblem` 為 `{ asset: string | null, provider: string | null, reason, detail: string | null }`。介面依 `reason` 顯示五語系訊息；`detail` 是英文技術細節，只供回報錯誤。

| `reason` | 意思 | 是否仍存進清單 |
| --- | --- | --- |
| `invalid_id` | 不是 `交易所:代號` 格式 | 否 |
| `unknown_asset` | 資料源沒有這個標的 | 否 |
| `no_provider` | 還沒有資料源負責該交易所 | 是 |
| `key_missing` | 資料源需要 Key 但尚未儲存（看 `provider`）。存入 Key 後自動開始串流 | 是 |
| `service_not_installed` | 已存 Key，但資料源的本機服務尚未安裝（永豐）。安裝後自動開始串流 | 是 |
| `rate_limited`、`network`、`rejected` | 資料源拒絕或連不上（看 `provider`） | 是 |

資料源無法確認標的是否存在時（例如離線，或 Shioaji），視為存在並照常訂閱。

### 備援切換

同一個交易所有多個資料源時，依登記順序使用第一個可用的：

- **連不上**：該資料源回報 `down` 並自行重連，期間由下一個資料源提供報價；連續正常 30 秒後切回。沒有備援時也只由該資料源自行重連。
- **需要使用者處理**（未存 Key、Key 錯誤、未安裝）：改用下一個資料源，不自動重試；儲存 Key、安裝服務或修改追蹤清單後才再次嘗試。
- `key_missing` 與 `service_not_installed` 只在沒有其他資料源可用時回報，且只回報第一順位的資料源。

### 永豐本機服務（決策 0013）

台股有兩種用法：存入永豐的 Key 與 Secret，由 Tickerscape 在背景執行永豐程式；或不存 Key，沿用使用者自己在 `127.0.0.1:8080` 啟動的服務（不能加 `--auth`）。存了 Key 就只用前者。

`ShioajiServiceState` 為 `{ available, installed, version, downloadUrl, downloadBytes, programPath, phase, problem }`。`available` 為 `false` 表示永豐沒有提供這個平台的程式，此時 `version`、`downloadUrl`、`downloadBytes` 為 `null`。`programPath` 是安裝後的檔案位置。

| `phase` | 意思 |
| --- | --- |
| `stopped` | 目前不需要，需要時會自己啟動；閒置兩分鐘也會停止 |
| `starting` | 登入與載入商品資料中 |
| `running` | 執行中 |
| `failed` | 啟動失敗，原因見 `problem` |

| `problem` | 意思與介面該給的指引 |
| --- | --- |
| `not_installed` | 尚未安裝 |
| `invalid_key` | 永豐不接受這組 Key：打錯、過期或沒有權限 |
| `onboarding_incomplete` | 尚未完成 API 同意書或模擬測試 |
| `unreachable` | 連不上永豐。最常見的原因是 AdGuard 等會檢查網路流量的防護軟體，請使用者把 `programPath` 加入排除清單 |
| `too_many_starts` | 一天內啟動太多次，稍後再試 |
| `failed` | 其他原因 |

`install_shioaji_service`、`remove_shioaji_service` 的錯誤代碼：`unsupported_platform`、`download_failed`、`checksum_mismatch`（下載的檔案與預期不符，已刪除）、`disk_error`。

## Events（核心 → 介面）

| 事件 | 內容 | 說明 |
| --- | --- | --- |
| `data://health` | `{ provider, state: "ok" \| "delayed" \| "down", quotaLeft? }` | 連線與額度狀態 |
| `data://quote` | `{ asset, price, changePct, volume, ts, delayed, dayHigh?, dayLow?, volumeDelta?, volumeIsTicks? }`（`price`、`dayHigh`、`dayLow` 為字串以保留精度；資料源沒給當日高低價時省略） | 只送給設定介面與解碼小卡，**絕不**送進主題 |
| `service://shioaji-download` | `{ receivedBytes, totalBytes }` | 安裝永豐程式的下載進度，約每 1% 一次 |
| `app://freeze` | `{ on }` | 靜止畫面切換狀態（由全域快捷鍵或設定按鈕觸發，100 毫秒內送達桌布與設定視窗） |
| `wallpaper://frame` | `{ t, params: Record<string, number>, events: string[] }` | 每秒一次，只送給桌布視窗；`params` 為 0..1，不含標的或價格 |
| `wallpaper://theme` | `{ themeId }` | 換主題時送給桌布視窗 |
| `wallpaper://active-theme` | `{ themeId }` | 自動換主題後送給所有視窗，讓設定介面更新「桌布使用中」標示 |
| `wallpaper://quality` | `"auto" \| "low" \| "medium" \| "high"` | 畫質設定改變時送出 |
| `wallpaper://enabled` | `{ enabled: boolean }` | 動態桌布開關狀態變更時送出（由介面或系統匣觸發），讓設定介面與系統匣勾選保持同步 |
| `wallpaper://pause` | `"fullscreen_app" \| "battery_saver" \| "on_battery" \| "covered" \| "locked" \| null` | 暫停原因改變時，**只送給該螢幕的桌布視窗**；`null` 代表恢復。`covered` 表示該螢幕的桌面完全被視窗蓋住（最大化，或多個視窗合起來蓋滿），`locked` 表示電腦已鎖定。主題執行環境（W07）收到後降頻或停止。桌布視窗要用 `getCurrentWebviewWindow().listen` 監聽，才不會收到其他螢幕的事件 |

## 桌布視窗與主題沙盒

桌布視窗（`wallpaper.html`）監聽以上事件，經 `packages/theme-runtime` 轉成 [theme-protocol](theme-protocol.md) 訊息，送進沙盒 iframe（`theme-frame.html?theme=<id>`）。主題所在的 iframe 沒有 `allow-same-origin`，並以 CSP `connect-src 'none'` 擋下網路與核心指令。`fullscreen_app`、`covered`、`locked` 時停止繪製，`battery_saver` 時降為 10 fps，`on_battery`（使用電池但未開省電模式）時降為 15 fps。

## 待決

- 型別定義的單一來源：由 Rust 以 `ts-rs` 或 `specta` 自動產生 TypeScript 型別（建議），或手寫同步。
