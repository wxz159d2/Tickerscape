# 0009 資料源連線用的相依套件

- 狀態：提案
- 日期：2026-12-15
- 提出者：claude
- 核准：待 human（human 已授權 claude 自行判斷並持續開發；此紀錄供事後確認）

## 背景

W02 資料中樞與 W03 轉接器需要 HTTP 與 WebSocket 連線。

## 決定

| 套件 | 用途 | 授權 |
| --- | --- | --- |
| reqwest 0.13 | REST 查詢（Tauri 已依賴同版本） | MIT 或 Apache-2.0 |
| tokio-tungstenite 0.30 | WebSocket 推播 | MIT |
| futures-util 0.3 | 讀取 WebSocket 串流 | MIT 或 Apache-2.0 |
| native-tls（間接） | TLS：Windows 用系統的 SChannel、macOS 用 Security framework | MIT 或 Apache-2.0 |
| tracing 0.1 | 日誌（Rust 規範已定） | MIT |

TLS 選系統原生實作而不是 rustls：憑證由作業系統管理，公司電腦的代理與自訂根憑證可以直接使用，也不必隨程式附帶根憑證清單。

## 影響

- 根目錄 `Cargo.toml` 的 `[workspace.dependencies]` 新增上列套件。
- Linux（v1.2 之後）會用 OpenSSL，屆時再確認授權。
