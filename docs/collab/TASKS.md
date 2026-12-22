# 任務看板

規則：只做「負責」是自己或「—」（未認領）的任務。認領時把「負責」改成自己、「狀態」改為「進行中」、填分支。狀態值：待辦、進行中、待審、卡住、完成。
編號 W 對應設計文件「開發內容」；S 為專案起步任務；C 為契約任務。

**2026-12-16 起由 antigravity 負責所有開發，claude 負責審查。工作順序見[持續工作單](WORK-antigravity.md)；下表標為 claude 的未完成任務一併移交。**

**2026-12-20 起，human 指示由 claude 接手主題拆層與效能工作（W08k）**，`themes/` 與 `packages/theme-sdk/` 的相關修改由 claude 進行；需要新圖時由 claude 提供 prompt、human 生成。

## 起步（先做）

| 編號 | 任務 | 負責 | 依賴 | 狀態 | 分支 |
| --- | --- | --- | --- | --- | --- |
| S01 | 在 Windows 與 Mac 安裝 Rust 工具鏈（rustup）與 Tauri 2 前置需求。Windows 已完成：Rust 1.100.1、pnpm 12.29.0、MSVC Build Tools 2022、WebView2；Mac 暫緩：目前沒有 Mac，macOS 版改由 GitHub Actions 的 macOS 環境建置，實機測試待定 | human | — | 完成（Mac 暫緩） | — |
| S02 | 建立 GitHub 遠端儲存庫：已建私有庫 https://github.com/wxz159d2/Tickerscape ，MVP 前轉公開 | human | — | 完成 | — |
| S03 | 建立 Tauri 2 專案骨架於 `apps/desktop`、Cargo workspace、`rust-toolchain.toml`、CI 建置兩平台 | claude | S01 | 完成 | claude/S03-core-scaffold |
| S04 | 建立 pnpm workspace、Svelte 5 設定介面骨架、ESLint/Prettier、i18n 函式庫與五語系空檔 | antigravity | S03 | 完成 | antigravity/S04-ui-scaffold |
| S05 | macOS 實機驗證：需要時租用雲端 Mac（MacinCloud 或 AWS EC2 Mac），驗證桌布嵌入與安裝流程 | human | W01、W12 | 待辦 | — |
| S06 | 首發前處理簽章：Apple Developer 帳號（每年 99 美元）；Windows 優先申請開源專案免費簽章計畫（例如 SignPath Foundation，條件待查證） | human | — | 待辦 | — |
| S07 | （選做）寄信向富果、永豐、Finnhub、OANDA 確認個人用途條款，確認後在 docs/data-sources.md 升為 A 級；claude 可代擬信件 | human | — | 待辦 | — |
| S08 | 完成永豐 Shioaji 前置作業：申請 API Key 與 Secret、簽署 API 同意書、完成模擬測試，並用官方安裝程式裝好 Shioaji 命令列工具，供開發實測 | human | — | 完成 | — |
| C01 | 審閱四份契約草案（theme-protocol、ipc、provider-adapter、layer-pack），雙方確認後標為「審閱中」 | claude + antigravity | — | 審閱中 | PR #22、#28 契約變更已由 antigravity 確認（D1） |

## MVP

| 編號 | 任務 | 負責 | 依賴 | 狀態 | 分支 |
| --- | --- | --- | --- | --- | --- |
| W01 | 桌布引擎：Windows WorkerW、macOS 桌面層級視窗、多螢幕、高 DPI、自動暫停。Windows 與即時行情畫面待審；macOS 待 S05 | claude | S03 | 進行中 | claude/W01-live-wallpaper |
| W02 | 資料中樞：轉接器框架、正規化、限流、快取、重連、備援 | claude | S03、C01 | 進行中 | claude/W02-hub-binance |
| W03 | 首批轉接器（見 docs/data-sources.md 與決策 0005）：Binance、Coinbase、CoinMarketCap、Finnhub、Alpaca、gold-api.com、OANDA、永豐 Shioaji（本機服務）、富果、證交所與櫃買 OpenAPI；每個轉接器附授權資訊 | claude | W02、S08（Shioaji 部分） | 進行中 | claude/W02-hub-binance（已合併）、claude/W03-finnhub（已合併）；claude/W03-shioaji-service（代管 Shioaji 服務，已合併） |
| W04 | 交易所行事曆：台股、美股、加密貨幣與 OANDA 商品的時段、假日、時區 | claude | S03 | 完成 | `crates/provider/src/calendar.rs`；假日表每年更新 |
| W05 | 訊號引擎 | claude | W02 | 完成 | claude/W05-signal-engine |
| W06 | 綁定引擎與密碼本 | claude | W05、C01 | 完成 | claude/W06-binding-engine |
| W07 | 主題執行環境：沙盒 iframe、訊息管道、效能預算 | antigravity | S04、C01 | 完成 | antigravity/W07-theme-runtime |
| W07b | 執行環境輕量化：計時器排程畫格、依 GPU 時間調整解析度、各螢幕被蓋住或鎖定時停止、關閉設定視窗即釋放。動到 `packages/theme-sdk/`、`apps/desktop/src/`、`crates/wallpaper/`，不動 `themes/` | claude | W07、W01 | 完成 | claude/W07b-light-runtime（PR #82 已合併） |
| W08 | 首發主題：韭菜生長圖、城市夜景、水族箱 | antigravity | W07、W13 | 完成 | antigravity/W08-launch-themes |
| W08b | 桌布美術提升：方向提案與樣張（`docs/design-studies/wallpaper-art/`）。選定方向後再分派各主題 | claude | W08 | 完成 | claude/W08-art-direction |
| W08c | 生成底圖與插畫圖層，依 `docs/design-studies/wallpaper-art/ASSET-BRIEF.md`；拆圖層與 G4/G5 候選 | antigravity | W08b | 進行中 | antigravity/W08c-layers（PR #35 已合併：G3-C 4 層、G2-B 6 層、G4 與 G5 候選）；已選星夜湖畔 C、螢光池 B、旅人 C，待拆圖層 |
| W08d | 即時光影引擎與正式主題：雨窗夜城、流光；動到 `themes/` 與 `packages/theme-sdk/` 的部分在此登記 | claude | W08b、W01 | 完成 | claude/W08d-ink-flow |
| W08e | 水族箱與韭菜田改為底圖加即時繪製（G3-C、G2-B） | antigravity | W08c、W08d | 完成 | antigravity/W08e-aquarium-live、antigravity/W08e-leek-live |
| W08g | 韭菜與魚改用真實素材，見[工作單](WORK-2026-12-16-sprites.md)。階段 1 素材候選待審；階段 2 接入 `themes/leek-field/`、`themes/aquarium/` | antigravity | W08e | 完成 | 素材已接入，並由 W08h 第 0b、0c 步重做 |
| W08h | **最優先**：星夜湖畔、螢光池、旅人、黃昏田野、深海礁岩做成會動的內建主題，見[優先工作單](WORK-2026-12-17-living-themes.md) | claude | W08d | 完成 | 第 0、0b、0c 步已合併（#66、#68、#69）；五款主題由 claude 依 human 指示完成，分支 claude/W08h-living-themes |
| W08k | 主題拆層與降低繪圖負荷：圖層重做、七款主題降載，並寫成[動態圖製作流程](../conventions/living-pictures.md)。韭菜田仍高於 12 ms 目標 | claude | W08h | 完成 | claude/W08k-5-themes（PR #84 已合併） |
| W08m | 韭菜田降載到 1080p 每格 12 ms 以內；動到 `themes/leek-field/` 與 `packages/theme-sdk/src/webgl/post.ts` | claude | W08k | 完成 | claude/W08m-leek-load（PR #86 已合併） |
| W08n | 韭菜田的雨改為落在田裡並濺起水花；動到 `themes/leek-field/` | claude | W08m | 完成 | claude/W08n-leek-rain（PR #87 已合併） |
| W08o | 星夜湖畔換上與背景同畫風的新船；動到 `themes/starry-lake/` | claude | W08k | 完成 | claude/W08o-lake-boat（PR #88 已合併） |
| W08p | 星夜湖畔移除與行情無關、隨機出現的魚躍漣漪；動到 `themes/starry-lake/` | claude | W08o | 完成 | claude/W08p-lake-no-fish（PR #89 已合併） |
| W08q | 螢光池補回狐狸被切掉的左後腳掌；動到 `themes/glow-pond/` | claude | W08p | 完成 | claude/W08q-fox-paw（PR #91 已合併） |
| W08r | 螢光池補回狐狸前腳掌與腳下影子；動到 `themes/glow-pond/` | claude | W08q | 完成 | claude/W08r-fox-front-paws（PR #92 已合併） |
| W08s | 螢光池湖面改為靜水倒影，動態改由碎月光、螢火蟲倒影與風紋表現，移除隨機漣漪；動到 `themes/glow-pond/` | claude | W08r | 完成 | claude/W08s-pond-still-water（PR #93） |
| W08t | 螢光池：月光與螢火蟲倒影共用同一組水波，移除直條狀光斑；水黽改為點水的螢火蟲；動到 `themes/glow-pond/` | claude | W23c | 完成 | PR #106 已合併 |
| W24a | 資安：核心指令逐視窗授權、CSP 收緊、開發用 vitest 升到 4；動到 `apps/desktop/src-tauri/` | claude | — | 完成 | PR #107 已合併 |
| W24 | 一鍵開始首頁、自然變化模式、修好從不變動的參數（`[contract]`，決策 0024）；動到 `apps/desktop/`、`crates/signals/`、`crates/bindings/`、`themes/*/bindings.default.json` | claude | W24a、W08t | 完成（決策已採納） | PR #108 |
| W25 | 天天能用（`[contract]`）：開機自動啟動、休市時畫面平靜、解碼小卡、九款主題長時間量測；動到 `apps/desktop/`、`crates/signals/`、`packages/contracts/`、`locales/` | claude | W24 | 待審 | claude/W25-daily-use |
| W26 | 設定頁整理：分頁減量、一頁一件事，見[工作單 C3](WORK-antigravity.md) | antigravity | W25 | 待辦 | — |
| W22 | 不存歷史的訊號換算：以各市場正常波動 σ 為尺標、開啟即有值的波動、持平門檻、事件回落重新觸發與各主題預設事件（決策 0022）；動到 `crates/signals/`、`crates/bindings/`、`themes/*/bindings.default.json` | claude | — | 完成 | claude/W22-signal-scale（PR #94 已合併） |
| W22b | 報價加入當日最高、最低價（`[contract]`，決策 0022），讓開啟時的波動改用振幅；動到 `crates/provider/`、`crates/providers/`、`crates/signals/` | claude | W22 | 完成 | claude/W22b-quote-day-range（PR #95 已合併） |
| W23 | 量能加速訊號（決策 0023）：資料源成交量統一為 `volume_delta`、`volume_pace` 訊號、爆量事件與各主題呈現 | claude | W22b | 完成（決策已採納） | claude/W23-volume-pace |
| W23a | 量能第一階段（`[contract]`，決策 0023）：報價新增 `volume_delta`、`volume_is_ticks`，各轉接器填入成交量或報價次數；動到 `crates/provider/`、`crates/providers/` | claude | W22b | 完成 | claude/W23a-volume-delta（PR #97 已合併） |
| W22c | 永豐的當日高低價（快照、tick_stk、quote_idx），見[工作單 B1](WORK-antigravity.md)；動到 `crates/providers/src/shioaji.rs` | antigravity | W22b | 完成 | antigravity/W22c-shioaji-day-range（PR #99 已合併） |
| T01 | 修正不穩定的 Finnhub 模擬連線測試，見[工作單 B2](WORK-antigravity.md)；動到 `crates/providers/src/finnhub.rs` | antigravity | — | 完成 | antigravity/T01-finnhub-flaky-test（PR #100 已合併） |
| W23b | 量能訊號第二階段：`volume_pace`、事件 `hold`、備援切換重設量能、設定介面量能狀態（決策 0023），見[工作單 B3](WORK-antigravity.md) | antigravity | W23a | 完成 | PR #101、#102、#103 已合併；換來源誤報由 claude/W23b-source-change-settle 修正 |
| W23c | 量能第三階段：九個主題的量能參數與爆量畫面（含城市夜景窗上雨滴），量測 GPU（決策 0023 第 5 節） | claude | W23b | 完成 | PR #105 已合併 |
| W09 | 設定介面：精靈、標的管理（不設檔數上限）、映射編輯器、資料源教學（顯示授權等級、是否需開戶、是否延遲；含 Shioaji 安裝與簽署教學） | antigravity | S04、C01 | 進行中 | Key 輸入介面已合併（PR #31）；永豐 Secret 欄位與安裝畫面、D7 無障礙與版面檢查、映射待做 |
| W10 | 隱身功能：老闆鍵與處理程序中性化（核心）＋解碼小卡（介面） | claude + antigravity | W01、W09 | 待審 | 靜止快捷鍵已合併（#64，決策 0018）；解碼小卡在 W25 |
| W11 | 多語系：五語系字串、標的在地名稱、格式 | antigravity | S04 | 進行中 | antigravity/W13c-followups（PR #30 已合併） |
| W12 | 打包與發行：兩平台安裝版與免安裝版、簽章、公證、自動更新（GitHub Releases）；開發期間不簽章 | antigravity | S03 | 待辦 | 規格已核准（決策 0017），做法見[工作單 C1、C2](WORK-antigravity.md)；簽章與公證另案 |
| W13 | 主題 SDK、範本、本機預覽、歷史回放資料 | antigravity | W07 | 進行中 | antigravity/W13c-followups（PR #30 已合併） |
| W14 | 官網與文件站（五語系），含「支援市場與資料授權」頁，內容以 docs/data-sources.md 為準 | antigravity | W11 | 進行中 | antigravity/W13c-followups、antigravity/W14c-open-source（PR #30、#32 已合併） |
| W18a | 圖層工坊（核心，決策 0006）：layers.json 型別、圖層匯入驗證（契約 layer-pack §4）、清除 EXIF、寫入主題包 | claude | S03 | 完成 | claude/S03-core-scaffold |
| W18b | 圖層工坊（前端，決策 0006）：prompt 產生器（契約 layer-pack §5）、layered-scene 主題（視差、動作、網格變形、心情變體）、工坊編輯介面 | antigravity | W07、W13 | 完成 | antigravity/W18b-layer-studio |

## 之後

| 編號 | 任務 | 負責 | 依賴 | 狀態 | 分支 |
| --- | --- | --- | --- | --- | --- |
| W15 | 進階功能（免費，v1.1）：警示動畫、聲景、歷史回放 | — | MVP | 待辦 | — |
| W16 | 社群主題庫（免費，v1.2）：主題索引放 GitHub、程式內瀏覽與下載 | — | W15 | 待辦 | — |
| W19 | 單張圖片加行情效果（決策 0021） | — | W08k | 待辦 | — |
| W20 | 影片桌布 MP4、WebM（決策 0021） | — | W19 | 待辦 | — |
| W21 | 自動換主題：固定、依序輪播、隨機播放，可自選主題與間隔；動到 `apps/desktop/`、`packages/contracts/`、`docs/contracts/ipc.md`、`locales/` | claude | — | 完成 | claude/W21-theme-rotation（PR #90 已合併） |
| W17 | Linux（社群） | — | MVP | 待辦 | — |
