# Rust 規範（apps/desktop/src-tauri、crates/）

- 版本：stable Rust，edition 2021；以 `rust-toolchain.toml` 固定版本（建立 Tauri 專案時加入）。
- 格式與檢查：提交前必跑 `cargo fmt --all` 與 `cargo clippy --all-targets -- -D warnings`。
- 錯誤處理：函式庫 crate 用 `thiserror` 定義錯誤型別；應用層可用 `anyhow`。不得在函式庫中 `unwrap()` / `expect()`，測試除外。
- 非同步：統一使用 `tokio`。
- 平台差異：用 `#[cfg(target_os = "windows")]` / `#[cfg(target_os = "macos")]` 隔離在 `platform` 模組，不要散落各處。
- 日誌：用 `tracing`；日誌中**不得**出現 API Key 原文，一律遮罩（`fh_****a91c`）。
- 轉接器：每個資料源一個模組，實作共用 trait（定義見 `docs/contracts/provider-adapter.md`），不得在轉接器外直接打 HTTP。
- 測試：單元測試放同檔 `mod tests`；轉接器以錄製好的回應檔做測試，CI 不打真實 API。
