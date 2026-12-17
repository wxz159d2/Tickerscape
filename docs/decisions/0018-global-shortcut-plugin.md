# 0018 採用 `tauri-plugin-global-shortcut` 實作全域快捷鍵（老闆鍵）

- 狀態：已採納
- 日期：2026-12-17
- 提出者：antigravity
- 核准：human（2026-12-17 核准）

## 背景

W10 需要支援「全域快捷鍵」（老闆鍵）：使用者在任何視窗操作時，按下自訂快捷鍵即可於 100 毫秒內讓所有桌布視窗進入無暗號靜止畫面（`app://freeze`）、隱藏解碼小卡，且快捷鍵須跨重啟保留，並在與其他程式衝突時告知使用者。

## 選項

1. **採用 Tauri 官方 `tauri-plugin-global-shortcut`（v2）**：底層使用 `global-hotkey`，於 Windows（`RegisterHotKey`）與 macOS（Carbon）註冊系統級全域快捷鍵，並在衝突時回傳註冊錯誤。授權為 Apache-2.0 OR MIT，與核心授權 Apache-2.0（決策 0015）相容，且與 Tauri 2 事件迴圈整合完整。
2. **自行呼叫作業系統原生 API（Win32 `RegisterHotKey` / macOS Carbon `RegisterEventHotKey`）**：須自行處理跨平台 FFI、訊息迴圈整合與快捷鍵字串解析，且會引入 `unsafe` 程式碼（與 workspace `unsafe_code = "deny"` 衝突）。

## 決定

採選項 1：於 `apps/desktop/src-tauri/Cargo.toml` 加入 `tauri-plugin-global-shortcut = "2"`，由 Rust 核心統一管理快捷鍵的解析、註冊、反註冊與 `settings.json` 持久化（前端不需額外開通插件權限）。

## 影響

- 新增一個 Tauri 官方相依套件 `tauri-plugin-global-shortcut`（Apache-2.0 OR MIT），符合決策 0015 的授權相容要求。
- Windows 與 macOS 皆可在任意視窗按下自訂快捷鍵並立即送出 `app://freeze` 事件；若與其他程式衝突，核心回傳 `hotkey_conflict` 錯誤代碼由介面以五語系提示使用者更換快捷鍵。
- 預設快捷鍵為 `Ctrl+Alt+Shift+F9`（human 一併核准），避免占用 VS Code 與 Visual Studio 的 `Ctrl+Shift+B`。使用者可自行更改或停用。
