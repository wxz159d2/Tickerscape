# 0008 使用 `windows` 套件呼叫 Win32 API

- 狀態：已採納
- 日期：2026-12-15
- 提出者：claude
- 核准：human（2026-12-15）

## 背景

W01 桌布引擎在 Windows 上要把視窗掛到桌面圖示後方（WorkerW），並讀取全螢幕程式與電池狀態，需要呼叫 Win32 API。

## 決定

使用 Microsoft 官方的 `windows` 套件（0.62 版，MIT 或 Apache-2.0）。只在 `crates/wallpaper` 的 Windows 平台模組使用，且只開啟需要的 API 分類。Tauri 本身已經依賴同一版本，不增加建置時間或授權風險。

工作區的 `unsafe_code` 從 `forbid` 改為 `deny`：平台 FFI 模組可以在模組層級標註允許並說明理由，其他程式碼仍然禁止。

## 影響

- `crates/wallpaper/Cargo.toml` 只在 Windows 目標引用。
- 之後 macOS 的桌布嵌入需要 Objective-C 橋接套件時，再另寫決策紀錄。
