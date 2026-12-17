# 0016 採用 `tauri-plugin-single-instance` 防止重複啟動多個程式實例

- 狀態：已採納
- 日期：2026-12-16
- 提出者：antigravity
- 核准：human（2026-12-16 核准）

## 背景

系統匣（W10）上線後，關閉設定視窗會隱藏至系統匣，讓動態桌布與行情串流在背景持續執行。若使用者再次從開始功能表或捷徑開啟 `tickerscape.exe`，在沒有單一實例檢查的情況下會同時啟動第二個程式實例，導致重複建立桌布視窗、重複建立行情連線，以及同時寫入同一份 `settings.json`。

## 選項

1. **採用 Tauri 官方 `tauri-plugin-single-instance`（v2）**：在第二個實例啟動時通知第一個實例顯示並聚焦既有的設定視窗，第二個實例隨即退出。授權為 Apache-2.0 / MIT，與核心 Apache-2.0（決策 0015）相容，且跨 Windows 與 macOS 皆由 Tauri 官方維護。
2. **自行以作業系統互斥鎖（Windows Named Mutex / macOS flock + IPC）實作**：須自行處理跨平台鎖定與跨程序喚醒視窗，維護成本與邊界錯誤風險高。

## 決定

採選項 1：於 `apps/desktop/src-tauri/Cargo.toml` 加入 `tauri-plugin-single-instance = "2"`，在偵測到重複啟動時呼叫 `tray::show_settings(app)` 顯示原本的設定視窗。

## 影響

- 新增一個 Tauri 官方相依套件 `tauri-plugin-single-instance`（Apache-2.0 OR MIT），符合決策 0015 的授權相容要求。
- 使用者無論從系統匣或桌面捷徑再次開啟 Tickerscape，都只會看到原本的設定視窗，不會產生雙重桌布或設定檔競爭寫入。
