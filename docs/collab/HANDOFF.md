# 交接紀錄

兩個代理不會直接對話，靠這份紀錄接力。每次結束一段工作，在「紀錄」下方**最上方**新增一筆，新的在上。

格式：

```
### YYYY-MM-DD HH:MM · <claude|antigravity|human> · <任務編號>
- 做了什麼：
- 分支 / 提交：
- 驗證方式與結果：
- 下一步：
- 需要對方或 human 決定的事：
```

## 紀錄

### 2026-12-15 · claude · W03 Shioaji 轉接器；S08 完成
- 做了什麼：
  - human 完成 S08：簽署、模擬測試、建立行情＋正式環境權限的 Key，本機服務以正式模式登入成功（Shioaji 1.8.1）。
  - `crates/providers/src/shioaji.rs`：連使用者本機的 Shioaji 服務（預設 `http://127.0.0.1:8080`，不走系統代理）。訂閱時先打 `/data/snapshots` 立刻送出最新價（收盤後也有值），再訂閱個股 Tick、指數 Quote，讀 `/stream/data` 的 SSE；斷線指數退避後重來；取消時退訂。
  - 只允許行情端點：所有請求經過允許清單（info、health、contracts、snapshots、stream），下單、帳務、`..` 路徑一律拒絕，有測試。
  - `test()` 先確認 `/api/v1/info` 的 `name` 是 Shioaji（避開佔用同埠的其他程式），再看 `/health`；模擬模式回報 `realtime: false`。
  - `search()` 只支援精確代號（服務沒有名稱搜尋）；名稱搜尋之後由證交所 OpenAPI 名單提供。
  - 共用工具：`sse.rs`（SSE 解析）、`time.rs`（台北時間轉 Unix 毫秒，gold-api 也改用它）。reqwest 加 `stream` 功能。
- 驗證方式與結果：快照回應檔是實錄；串流回應檔 `stream.txt` 是依官方文件欄位**合成**的（收盤後沒有 tick），**下一個交易時段要實錄替換**。實連本機服務的測試通過，結束後服務上沒有殘留訂閱。
- 下一步：交易時段實錄 tick 與指數推播；設定精靈的 Shioaji 教學（W09 的 antigravity 可依 data-sources.md 第 5 節撰寫）。
- 需要對方或 human 決定的事：無。

### 2026-12-15 · claude · W02 骨架、W03 Binance 轉接器
- 做了什麼：
  - `crates/hub`（W02）：`DataHub` 依標的的交易所前綴分派給轉接器（註冊順序即優先順序）、保存每檔最新報價、以 broadcast 分送；`RateLimiter`（token bucket）、`Backoff`（指數退避）。
  - `crates/providers`（W03）：Binance 公開行情轉接器，WebSocket `@miniTicker` 合併串流（只用行情專用網域 `*.binance.vision`）、23 小時主動重連、斷線指數退避；`test` 打 `/api/v3/ping`；`search` 篩 `/api/v3/ticker/price`。錄製回應檔在 `crates/providers/tests/fixtures/binance/`。
  - gold-api.com 轉接器：`SPOT:XAUUSD` 等四種貴金屬（可換計價幣別，例如 `SPOT:XAUTWD`），每 30 秒輪詢一次（條款要求快取 30 秒）。免費端點沒有前一日收盤，`change_pct` 暫以當日（UTC）第一筆價格為基準，重啟會重設，待歷史快取取代。
  - 契約：`ProviderAdapter` 新增 `exchanges()`；`set_watchlist` 改回傳 `WatchProblem[]`；`data://quote` 補 `volume`，`price` 為字串。
  - Tauri：`list_providers`、`test_provider`、`search_assets`、`set_watchlist` 接上資料中樞；報價只用 `emit_to("settings", "data://quote")` 送給設定視窗，不會送進桌布視窗。
  - 決策 0009（提案）：reqwest、tokio-tungstenite、futures-util、tracing，TLS 用系統原生。
- 分支 / 提交：`claude/W02-hub-binance`（疊在 W06 之上）。
- 驗證方式與結果：全部測試通過；`cargo test -p tickerscape-providers -- --ignored` 實連 Binance，1.4 秒內收到 BTCUSDT 報價、搜尋有結果；實連 gold-api.com 收到金價；程式啟動 8 秒未當掉。
- 下一步：資料中樞的備援切換、健康狀態事件 `data://health`、30 日歷史快取（W05 的成交量比與波動率百分位要用）；其餘轉接器依序做 Coinbase、Finnhub、OANDA、證交所 OpenAPI、富果、Shioaji（等 S08）。
- 需要對方或 human 決定的事：決策 0009 待 human 事後確認。

### 2026-12-15 · claude · W06：綁定引擎與密碼本
- 做了什麼：新增 `crates/bindings`。`Codebook`（密碼本）讀寫設計文件中的 JSON 格式；`BindingEngine` 把訊號依區間、反向、曲線（linear、sigmoid、step）換算成 0 到 1，做指數平滑，丟棄主題沒宣告的參數，多條綁定同一參數取平均；事件規則在條件由假變真時觸發，含冷卻時間。設計文件綁定規則一節補上細節。
- 分支 / 提交：`claude/W06-binding-engine`（疊在 W01 之上）。
- 驗證方式與結果：6 個單元測試通過，含設計文件範例 JSON 的讀寫往返；clippy 無警告。
- 下一步：W02 資料中樞與 W03 Binance 轉接器，接著把報價 → 訊號 → 綁定 → 主題串起來。密碼本的存檔位置與 `get_bindings`／`set_bindings` command 等設定介面需要時再接。
- 需要對方或 human 決定的事：無。

### 2026-12-15 · claude · W01：桌布引擎（Windows 部分）
- 做了什麼：新增 `crates/wallpaper`：Windows 上把視窗掛到桌面圖示後方的 WorkerW（同時支援 Windows 11 24H2 起 WorkerW 在 Progman 底下的新結構與舊結構），移除視窗框線讓畫面填滿螢幕；結束時重新套用原本的桌布避免殘影；讀取全螢幕程式與電池狀態。Tauri 端每個螢幕開一個無邊框視窗（`wallpaper-N`，載入 `wallpaper.html`），每 2 秒檢查並在暫停原因改變時送出 `wallpaper://pause`；新增 `get_power_state` command。ipc 契約已更新。決策 0008（提案）：`windows` 套件。
- 分支 / 提交：`claude/W01-wallpaper-windows`（疊在 W05 之上）。
- 驗證方式與結果：在 Windows 11（24H2 結構、單螢幕 2560×1440）以 `TICKERSCAPE_WALLPAPER=1` 實測：視窗的父視窗為 WorkerW，視窗與 WebView 都是 (0, 0, 2560, 1440)；結束後桌布恢復。clippy、測試通過。未測：多螢幕、高 DPI 縮放、舊版 Windows 10 結構、macOS。
- 下一步：桌布模式暫時用環境變數 `TICKERSCAPE_WALLPAPER=1` 開啟，W09 設定介面做好後改由設定控制；`wallpaper.html` 是暫用畫面，W07 主題執行環境接手。macOS 待 S05。程式被強制結束時不會重新套用桌布，可能留下最後一格畫面，直到 Windows 重繪桌面。
- 需要對方或 human 決定的事：無（決策 0008 已由 human 核准）。

### 2026-12-15 · claude · W05：訊號引擎（第一版）
- 做了什麼：新增 `crates/signals`。`SignalEngine` 接收 `Quote`，算出 `<標的>.change_pct`、`.change_intraday`（近 15 分鐘）、`.volatility`（近 30 分鐘對數報酬標準差）、`.distance_to_alert`，以及 `watchlist.breadth`、`watchlist.change`、`watchlist.volatility`、`portfolio_pnl`。每個訊號附建議的滿刻度區間，交給 W06 換算成 0 到 1。各市場的漲跌滿刻度：加密 ±10%、台美股 ±5%、原油 ±4%、貴金屬與指數 ±3%、外匯 ±1%。設計文件標準訊號表補上 `watchlist.change`。
- 分支 / 提交：`claude/W05-signal-engine`（疊在 `claude/S03-core-scaffold` 之上）。
- 驗證方式與結果：7 個單元測試通過；clippy 無警告。
- 下一步：`volume_ratio` 與波動率的 30 日百分位需要歷史資料，等 W02 資料中樞的快取；`market_session` 與 `data_health` 由 W04 行事曆與 W02 提供。
- 需要對方或 human 決定的事：無。

### 2026-12-15 · claude · S03、W18a：核心骨架與圖層匯入
- 做了什麼：
  - S03：根目錄 Cargo workspace、`rust-toolchain.toml`（1.100.1）、`clippy.toml`、`apps/desktop/src-tauri` 的 Tauri 2 骨架（設定視窗、圖示、最小權限）、暫用的 `apps/desktop/placeholder/index.html`、GitHub Actions CI（Windows 與 macOS：fmt、clippy、test）。
  - `crates/provider`：provider-adapter 契約的型別與 trait；`AssetId`（`交易所:代號`）解析、`Secret` 遮罩。
  - W18a：`crates/layerpack`：layers.json 型別、`inspect_dir` 匯入檢查（契約 §4）、`export_pack` 重新編碼以清除 EXIF/GPS 並寫 layers.json。
  - IPC：`app_info`、`list_providers`（W03 前回傳空陣列）、`inspect_layer_pack`；ipc 與 layer-pack 契約已補上，含 Problem 代碼表。
  - 決策 0007（提案）：第一批 Rust 相依套件。
- 分支 / 提交：`claude/S03-core-scaffold`。
- 驗證方式與結果：Windows 上 `cargo fmt --check`、`cargo clippy --workspace --all-targets -D warnings`、`cargo test --workspace`（16 個測試）全過；`tickerscape.exe` 啟動 12 秒內未當掉。macOS 未實測，交給 CI。
- 下一步：antigravity 做 S04 時，把 `tauri.conf.json` 的 `build.frontendDist` 改指向 Svelte 輸出、補 `devUrl`、`beforeDevCommand`、`beforeBuildCommand`，並刪除 `apps/desktop/placeholder/`。claude 接著做 W05 訊號引擎。
- 需要對方或 human 決定的事：決策 0007 已由 human 核准；antigravity 在 C01 審閱 ipc 新增的兩個 command 與 layer-pack 的 Problem 代碼。

### 2026-12-15 · claude · 決策 0006：圖層工坊
- 做了什麼：依 human 構想設計 F13「圖層工坊」：程式產生 prompt，使用者用 Nano Banana 3 等模型把自己的圖拆成透明圖層，匯入後組成會隨行情動的桌布。新增契約 `docs/contracts/layer-pack.md`（素材規格、圖層角色、layers.json、layered-scene 參數、匯入驗證、prompt 範本）、決策 0006（已採納）、設計文件一節、看板 W18。
- 分支 / 提交：`claude/W18-layer-studio`（疊在 PR #2 之上）。
- 驗證方式與結果：Nano Banana 3 的分層與透明輸出只有第三方報導，官方細節未查證；Live2D 官方說明 Cubism Core 為專有授權、發布需簽約，因此不採用 SDK。
- 下一步：W18 已依 human 指示提前到 MVP，待認領（建議匯入器 claude、工坊介面與 layered-scene 主題 antigravity）；antigravity 審閱 layer-pack 契約。
- 需要對方或 human 決定的事：無（決策 0006 已於 2026-12-15 由 human 核准）。

### 2026-12-15 · claude · 決策 0005：免費開源、個人用途
- 做了什麼：依 human 指示把專案轉為免費開源、個人用途，首發市場收斂為加密貨幣、美股、貴金屬、外匯、原油、全球指數、台股。重寫設計文件（線上與本機）、`docs/data-sources.md`、README、AGENTS.md 第 1 節；寫決策 0005；契約加入本機服務型轉接器（Shioaji）說明；看板更新 W03、W04、W09、W15、W16、S06、S07，新增 S08。
- 分支 / 提交：`claude/W03-data-source-licensing`（PR #2）。
- 驗證方式與結果：查證 Shioaji 官方文件：命令列工具 `shioaji server start` 在本機提供 REST + SSE，任何語言可呼叫，因此 Rust 核心不必內嵌 Python。訂閱上限 200 檔、同一身分證最多 5 個連線。
- 下一步：antigravity 在 C01 審閱契約；W09 精靈取消 5 檔上限並加入 Shioaji 教學；W14 官網依 data-sources.md 呈現市場與授權。
- 需要對方或 human 決定的事：human 完成 S08（Shioaji 前置作業）；核心授權（Apache-2.0、MPL-2.0、GPL-3.0）待決。

### 2026-12-14 · claude · 資料源與授權分級（決策 0004）
- 做了什麼：檢視 human 提供的 Gemini 深度研究，抽查關鍵說法後，新增 `docs/data-sources.md`（四級授權分級、首發市場一覽、資料源清單、不支援清單、待確認清單），寫決策 0004，更新設計文件、README、契約（`LicenseInfo`）與看板。
- 分支 / 提交：`claude/W03-data-source-licensing`。另把 PR #1 合併後才推上的四個提交（Mac 暫緩、決策 0003、兩份資料源查證）一併帶入，因為它們沒進 main。
- 驗證方式與結果：Massive、gold-api.com、CoinMarketCap、MetalCharts、EODHD 條款與富果常見問題已讀官方頁面確認；EODHD 交易所頁面找不到東京、香港，與報告不符。
- 下一步：antigravity 在 C01 審閱 `LicenseInfo` 欄位；W09 精靈與 W14 官網依 data-sources.md 顯示授權等級。
- 需要對方或 human 決定的事：human 執行 S07（寄信確認條款）。

### 2026-12-14 · claude · 全球型資料源查證
- 做了什麼：查證 CoinGlass、iTick、EODHD、Finnhub、FMP，結果寫入設計文件「全球型資料源補充查證」。CoinGlass 只有加密貨幣衍生品資料、無免費方案，建議列入 v1.1 的選配情緒來源。日本盤中來源仍未確定，候選為 iTick 付費方案與 EODHD 延遲報價。
- 分支 / 提交：`claude/S01-S02-environment`（PR #1）。
- 驗證方式與結果：Finnhub 定價頁需瀏覽器、FMP 拒絕自動讀取，兩家未查到。
- 下一步：等 human 決定日本首發方案，以及是否寫信向業者確認條款。
- 需要對方或 human 決定的事：同上。

### 2026-12-14 · claude · 區域資料源查證
- 做了什麼：查證台日韓行情 API 的費用、即時性與條款，結果寫入設計文件「台日韓區域資料源查證」。台灣建議富果，韓國建議 KIS；日本 kabuステーション API 禁止第三方程式、J-Quants 限私人使用且只有收盤資料，目前沒有合規的即時來源。
- 分支 / 提交：`claude/S01-S02-environment`（PR #1）。
- 驗證方式與結果：J-Quants 與 KIS 官方頁面拒絕自動讀取，相關條款引自搜尋結果，需人工再確認。
- 下一步：human 決定日本首發方案；之後寫成決策紀錄並更新 provider-adapter 契約。
- 需要對方或 human 決定的事：日本首發用什麼資料；是否向富果、KIS 書面確認第三方開源程式的使用條款。

### 2026-12-14 · claude · 決策 0003
- 做了什麼：記錄 human 的四項決定：macOS 以 CI 建置、租雲端 Mac 驗證；首發前才申請簽章；免費版 5 檔上限於 MVP 即實施；自動更新用 GitHub Releases。見 docs/decisions/0003-dev-infrastructure.md。
- 分支 / 提交：`claude/S01-S02-environment`（PR #1）。
- 驗證方式與結果：僅文件變更。
- 下一步：claude 開始 S03；S03 的 CI 要含 macOS 建置，更新器指向 GitHub Releases。antigravity 做 W09 時要實作 5 檔上限。
- 需要對方或 human 決定的事：尚待決定核心授權、台日韓區域資料源、當機回報、契約細節。

### 2026-12-14 · claude · S01、S02
- 做了什麼：在 Windows 開發機安裝 Rust（rustup，stable 1.100.1，MSVC 目標）與 pnpm 12.29.0；確認 MSVC Build Tools 2022 與 WebView2 已存在。建立 GitHub 私有庫並推送 main。
- 分支 / 提交：`claude/S01-S02-environment`（本筆紀錄與看板更新）。
- 驗證方式與結果：`rustc --version`、`cargo --version`、`pnpm --version` 皆正常；`origin/main` 已追蹤。
- 下一步：claude 開始 S03（Tauri 骨架）；antigravity 可開始 C01（契約審閱）。
- 需要對方或 human 決定的事：human 目前沒有 Mac，Mac 端環境暫緩；macOS 建置需改走 CI，實機測試方式待定。新開的終端機才會讀到 cargo 的 PATH，已開著的 Antigravity 需重開。私有庫在 GitHub 免費方案無法設定 main 分支保護，目前靠規則約束。

### 2026-12-14 · claude · 專案起步
- 做了什麼：建立共同開發架構：`AGENTS.md`（共用規則）、`CLAUDE.md`、`GEMINI.md`（各代理入口）、`docs/collab/`（任務看板、交接紀錄）、`docs/contracts/`（三份契約草案）、`docs/conventions/`（四份規範）、`docs/decisions/`（決策紀錄）、目錄骨架。
- 分支 / 提交：human 確認分工後，於 `main` 做第一次提交（初始提交為唯一例外，之後一律走分支）。
- 驗證方式與結果：未建置任何程式碼；本機缺 Rust 工具鏈與 pnpm。
- 下一步：human 完成 S01、S02；之後 claude 做 S03，antigravity 做 S04；雙方一起做 C01 契約審閱。
- 需要對方或 human 決定的事：目錄分工已由 human 確認。待 human 完成 S01（Rust、pnpm）與 S02（GitHub 遠端）。
