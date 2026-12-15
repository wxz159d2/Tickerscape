# 0007 核心的第一批 Rust 相依套件

- 狀態：已採納
- 日期：2026-12-15
- 提出者：claude
- 核准：human（2026-12-15）

## 背景

AGENTS.md 第 7 節要求新增第三方相依套件前確認授權並寫入決策紀錄。S03（核心骨架）與 W18a（圖層匯入）需要第一批套件。核心授權仍待決（Apache-2.0、MPL-2.0、GPL-3.0），以下套件與三者都相容。

## 決定

| 套件 | 用途 | 授權 |
| --- | --- | --- |
| tauri、tauri-build 2 | 桌面框架（0001 已定） | MIT 或 Apache-2.0 |
| serde、serde_json | 設定檔、IPC、layers.json | MIT 或 Apache-2.0 |
| thiserror | 函式庫錯誤型別 | MIT 或 Apache-2.0 |
| tokio | 非同步執行環境（Rust 規範已定） | MIT |
| async-trait | `ProviderAdapter` trait | MIT 或 Apache-2.0 |
| rust_decimal | 報價價格，避免浮點誤差 | MIT |
| png | 圖層驗證與清除中繼資料 | MIT 或 Apache-2.0 |
| tempfile（僅測試） | 測試用暫存資料夾 | MIT 或 Apache-2.0 |

刻意不用功能更多的 `image` 套件：圖層工坊只需要讀寫 PNG，`png` 較小、相依較少。

## 影響

- 根目錄 `Cargo.toml` 以 `[workspace.dependencies]` 統一版本，各 crate 用 `workspace = true` 引用。
- 之後新增套件時，在本檔追加或另寫決策紀錄。
