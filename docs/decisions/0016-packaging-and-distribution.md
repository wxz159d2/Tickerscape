# 0016 打包規格：安裝版、免安裝版與第三方授權聲明（W12）

- 狀態：提案
- 日期：2026-12-17
- 提出者：antigravity
- 核准：human

## 背景

依決策 0001，Tickerscape 須於 Windows 與 macOS 同步首發，且兩平台皆須同時提供**安裝版**與**免安裝版（Portable）**。另依決策 0015，專案採 Apache-2.0 授權並包含少數未修改之 MPL-2.0 Rust 相依套件，發行安裝檔與壓縮包時必須隨附完整的第三方授權聲明。

本決策僅定義打包格式、免安裝設定檔位置與第三方授權聲明產生方式；**不包含**程式碼簽章、macOS 公證（Notarization）、自動更新伺服器與實際公開發行（該等項目涉及付費憑證與 `.github/workflows/`，另案處理）。

## 選項

### 1. Windows 打包格式

1. **NSIS 安裝檔（`.exe`）+ 免安裝 `.zip`**（建議）：
   - 優點：Tauri 2 原生支援 `nsis` 產出，支援「僅目前使用者安裝」（不需系統管理員權限）與繁中／簡中／英／日／韓安裝介面；免安裝版以同一份建置好的主程式 + WebView2 載入器 + `portable` 標記檔封裝成 `.zip`，解壓即用，不寫入登錄檔。
   - 缺點：需維護一份小型打包腳本組裝免安裝 `.zip`。
2. **僅 MSI（WiX）+ 免安裝 `.zip`**：
   - 優點：企業環境群組原則好部署。
   - 缺點：對個人使用者而言安裝步驟較繁瑣、多語系設定較重，且 Tickerscape 定位為個人使用（決策 0005）。

### 2. macOS 打包格式

1. **`.dmg` 安裝映像（Universal / arm64 + x86_64）+ 免安裝 `.zip`（內含 `.app` 與說明）**（建議）：
   - 優點：`.dmg` 為 macOS 最標準的拖曳安裝體驗；`.zip` 直接解壓即可從任意目錄執行 `.app`，搭配旁置 `Tickerscape-Data/`（或 `portable` 標記）達成免安裝模式。
   - 缺點：未公證前首次啟動需由使用者依文件於系統設定放行（已屬本決策範圍外的公證階段議題）。
2. **僅 `.pkg` 安裝程式**：
   - 優點：可自動安裝到 `/Applications`。
   - 缺點：不符合免安裝需求，且使用者較難直接檢視內容。

### 3. 免安裝模式的資料與設定存放策略

1. **偵測執行檔旁 `portable` 標記檔（或 `data/` 目錄）切換設定與主題資料夾；API Key 仍維持作業系統鑰匙圈**（建議）：
   - 優點：設定檔（`settings.json`）、自訂圖層包與快取全部留在隨身資料夾，不汙染系統 `%APPDATA%` / `~/Library/Application Support`；同時嚴格遵守安全底線——**API Key 絕不落盤成明文檔**，仍存放於系統鑰匙圈（決策 0012），換機器時由使用者重新輸入。
   - 缺點：隨身碟換電腦時需重新輸入 API Key（對安全而言是必要取捨）。
2. **連 API Key 一併存進隨身資料夾**：
   - 優點：換機器免重輸。
   - 缺點：違反決策 0012 與專案安全原則（金鑰不得寫入設定檔或本機檔案），排除。

### 4. 第三方授權聲明產生方式

1. **建置腳本自動彙整 Rust（`cargo-about` 或 `cargo metadata`）+ 前端（`pnpm licenses list --json`）產出 `THIRD_PARTY_LICENSES.txt`**（建議）：
   - 優點：可重現、零人工遺漏；每次打包自動檢查是否出現與 Apache-2.0 不相容的授權（如 GPL/AGPL），並將所有相依套件名稱、版本、授權種類與聲明文字（含 MPL-2.0 原始碼取得說明）寫入 `THIRD_PARTY_LICENSES.txt`，與 `LICENSE`、`NOTICE`、`CREDITS.md` 一同包進安裝檔與免安裝 `.zip`。
   - 缺點：打包環境需安裝對應 CLI（或以純 Node/Rust 腳本讀 `Cargo.lock` + `pnpm-lock.yaml` 免額外全域工具）。
2. **人工維護一份授權清單**：
   - 優點：免寫腳本。
   - 缺點：相依套件更新時極易漏列或過期，有合規風險。

## 決定

1. **Windows**：使用 Tauri 2 `nsis`（per-user 安裝）作為安裝版，另以打包腳本產出免安裝 `.zip`（內含主程式、`portable` 標記檔、`LICENSE`、`NOTICE`、`THIRD_PARTY_LICENSES.txt`）。
2. **macOS**：使用 Tauri 2 `.dmg` 作為安裝版，另產出免安裝 `.zip`（內含 `.app` 與授權檔；若 `.app` 同層存在 `portable` 標記檔則啟用免安裝資料目錄）。
3. **免安裝資料目錄**：偵測到 `portable` 標記檔時，設定檔、圖層工坊作品與 Shioaji 本機服務安裝目錄改存於執行檔旁的 `data/`；**API Key 仍一律存於系統鑰匙圈，不寫入檔案**。
4. **第三方授權聲明**：新增 `scripts/generate-third-party-licenses.mjs`（以 `cargo metadata --format-version 1` 搭配 `pnpm licenses list --json`，不需額外全域 Rust 工具），於打包前自動產生 `THIRD_PARTY_LICENSES.txt` 並驗證無 GPL/AGPL 等不相容授權，隨所有安裝版與免安裝版一同散布。
5. **範圍界線**：本決策不包含程式碼簽章、Apple 公證、自動更新端點與 GitHub Release workflow 變更。

## 影響

- `apps/desktop/src-tauri/tauri.conf.json`：補齊 `bundle`（`nsis`、`dmg`、資源檔含 `LICENSE`、`NOTICE`、`THIRD_PARTY_LICENSES.txt`）。
- `apps/desktop/src-tauri/src/store.rs`（及資料目錄解析處）：新增 `portable` 標記檔偵測，切換至執行檔旁 `data/`。
- `scripts/generate-third-party-licenses.mjs`：新增第三方授權檢查與產生腳本（待本決策核准後實作）。
- `docs/collab/TASKS.md`：核准後展開 W12 實作與本機打包驗證任務。
