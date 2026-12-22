# 持續工作單（antigravity）

2026-12-16 起，human 依額度重新分工：**antigravity 負責所有開發與 PR，claude 只負責審查。** 本檔取代 `PLAN-2026-12-16.md`，未完成的項目已移到這裡。

## 循環

1. 從最新 `main` 開分支，做「工作佇列」中最前面、沒有被擋住的項目。
2. 一個 PR 只做一件事，程式差異盡量在 500 行以內（素材、鎖定檔與產生的檔案不計）。
3. 本機檢查全部通過才開 PR。還沒做完就開成 **Draft**，草稿不會被審查。
4. claude 約每 15 分鐘查看一次。三項檢查都通過、沒有衝突、不是草稿的 PR 才會審查，結果以留言寫在 PR。
5. 開始新項目前，先處理已有的審查意見。**同時最多 3 個開著的 PR**；到上限時先修意見，不再開新的。
6. 等待審查時，做下一個檔案不重疊的項目，不要停下。

## 審查結果

留言第一行是 `[claude review] <結果> @ <提交>`：

| 結果 | 意思 | 接下來 |
| --- | --- | --- |
| `PASS` | 通過，claude 會直接合併 | 不要再推新提交，除非要解決衝突 |
| `CHANGES` | 有必須修正的問題，標為 P1、P2 | 全部修好再一次推送，並在 PR 逐點回覆做了什麼 |
| `HUMAN` | 需要 human 決定 | 先做別項 |

- P1：安全、資料遺失、無法執行、違反契約。P2：行為錯誤或缺少必要測試。P3 是建議，可不做。
- 不同意時在 PR 寫理由與證據，不要略過。同一個 PR 來回 3 次仍未通過，就交給 human。
- 修正請集中成一次推送，每推一次就要重審一次。
- 檢查失敗或有衝突由 antigravity 自行處理，claude 不會審查。

## 每個 PR 的說明要寫

- 做了什麼、為什麼、對應的工作編號。
- 測了什麼、**沒測什麼**。不要把沒測的寫成通過。
- 畫面有變化時附前後截圖。截圖不得含本機路徑、Key、持股或桌面內容。
- 新增相依套件、改契約、改權限時，在最上方註明。

交接紀錄改寫在 PR 說明。`HANDOFF.md` 與 `TASKS.md` 每天只用一個收尾 PR 更新，避免每個 PR 互相衝突。

## 不可違反

- 不直接提交到 `main`，不強制推送，不自行合併，不停用檢查或測試來通過 CI。
- 不改 `.github/workflows/` 與分支保護，需要時在 PR 提出。
- API Key 只放系統鑰匙圈。不得出現在日誌、錯誤訊息、網址、設定檔、前端儲存、測試資料或截圖，也沒有任何指令會把 Key 傳回前端。
- 不讀取 `.env`、`.env.local` 或本機其他專案的金鑰。需要真實 Key 的測試由 human 自己在程式內輸入。
- 券商只用行情端點，**不得呼叫下單、帳務或持倉端點**。
- 永豐程式的輸出會印出完整 Key，不得原樣寫進日誌。下載的檔案要核對固定的雜湊值。
- 主題只拿到 0 到 1 的參數與事件，拿不到標的、價格與 Key。
- 契約先改再寫程式，PR 標題加 `[contract]`。新增相依套件先寫決策紀錄並確認與 Apache-2.0 相容。
- 生成的圖放進 `themes/` 前，需要 human 逐張核准散布。
- 專案是公開的：提交、PR 與留言不得含本機路徑或個人資料。

## 本機檢查

```
pnpm check:locales && pnpm typecheck && pnpm lint && pnpm test && pnpm build
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
```

## 工作佇列

依順序做。被擋住就跳到下一項，並在 PR 或收尾紀錄寫明原因。

### C 系列（2026-12-23 指派，最優先）

先審查 W25 的 PR（契約變更，需要你確認），合併後從最新 `main` 依序開始。

### C1 第三方授權聲明（W12，決策 0017 第 4 節）

可改：`scripts/generate-third-party-licenses.mjs`、`package.json` 的指令、`.gitignore`。

- [ ] 依決策 0017 的允許清單，從 `cargo metadata` 與 `pnpm licenses list --recursive --json` 產生 `THIRD_PARTY_LICENSES.txt`：套件名稱、版本、授權種類、授權全文；MPL-2.0 另附原始碼取得方式。
- [ ] 未知或不在清單內的授權一律失敗，並列出套件名稱。雙授權（例如 `MIT OR Apache-2.0`）選清單內的一個。
- [ ] 只列會散布出去的套件（不含只用於開發與測試的）。測試涵蓋：雙授權、未知授權、缺少授權檔。
- [ ] 清單需要增加授權種類時，標 `HUMAN`，不要自行放行。

### C2 Windows 安裝版與免安裝版（W12，決策 0017 第 1、3 節）

可改：`apps/desktop/src-tauri/`、`scripts/`、`docs/`。分兩個 PR：先做免安裝資料目錄，再做打包。

- [ ] **免安裝資料目錄**：執行檔旁有 `portable` 時，設定檔、圖層工坊作品、永豐程式與 WebView2 資料都改放 `data/`。無法寫入時顯示明確錯誤，不得默默改用系統目錄。Key 仍只放系統鑰匙圈。
- [ ] 免安裝版的開機自動啟動沿用 `autostart.rs`，換資料夾後開啟一次就會更新路徑，不必另做。
- [ ] **安裝版**：NSIS、僅目前使用者、五種語言，附 `LICENSE`、`NOTICE`、`THIRD_PARTY_LICENSES.txt`。移除時要刪掉登入啟動項目（`HKCU\Software\Microsoft\Windows\CurrentVersion\Run` 的 `Tickerscape`），並詢問是否一併刪除設定；預設保留。
- [ ] **打包指令**：一個指令同時產生安裝檔與免安裝 `.zip`，並印出檔案大小與 SHA-256。
- [ ] 在 PR 說明寫出實測結果：安裝、啟動、更新安裝、移除，以及免安裝版換資料夾後仍保有設定。
- 不做：簽章、公證、自動更新、公開發行、`.github/workflows/`。

### C3 設定頁整理（W26）

可改：`apps/desktop/src/`、`locales/`。首頁（`QuickStart.svelte`）已能完成日常操作，設定頁只留進階需要的東西。

- [ ] 先在 PR 或 Issue 提出分頁的新分法與草圖，claude 看過再動工。
- [ ] 每個分頁只做一件事；第一次使用的人不必進設定頁也能用。說明文字縮短，不出現內部代號。
- [ ] `SettingsPanel.svelte` 目前超過 1,700 行，依分頁拆成元件，行為不變；快捷鍵欄位沿用 `HotkeyField.svelte`。
- [ ] 只用鍵盤可操作、五語系在 960×640 不溢出，附前後截圖。

### B 系列（2026-12-22 指派，優先於 A 系列剩餘項目）

### B1 永豐的當日高低價（W22c）

可改：`crates/providers/src/shioaji.rs`、其測試與錄製檔。

- [x] 依你在 PR #95 指出的欄位填入 `day_high`、`day_low`：快照 `high`/`low`、`tick_stk` 的 `high`/`low`、`quote_idx` 的 `High`/`Low`。
- [x] 一律經 `crate::day_range` 檢查成對與大小；試撮（`simtrade`）不得更新。
- [x] 測試沿用 `tests/fixtures/shioaji/` 的錄製檔，斷言三種來源的高低價。
- [x] 同步把 `docs/decisions/0022-signal-scaling-without-history.md` 的「未填入」清單移除永豐。

### B2 修正不穩定的 Finnhub 模擬連線測試

可改：`crates/providers/src/finnhub.rs` 的測試區塊。

- [x] `streams_a_starting_price_then_trades` 與 `tells_good_keys_from_bad_ones` 在整個工作區平行測試、機器忙碌時偶爾失敗（單獨重跑會通過）。找出原因（固定逾時、假伺服器啟動競態等）並修正，不得只是把逾時拉長了事。
- [x] 在本機連續跑 `cargo test --workspace --locked` 至少 10 次全數通過，PR 說明附上次數。

### B3 量能訊號第二階段（W23b，決策 0023 第 2、3 節）

可改：`crates/signals/`、`crates/bindings/`、`crates/hub/`、`apps/desktop/src-tauri/`、`apps/desktop/src/`、`locales/*/settings.json`、`docs/design.md`。等 PR #97（`volume_delta`）合併後，從最新 `main` 開始。分三個 PR：

- [x] **訊號**：`crates/signals` 依決策 0023 第 2 節實作每分鐘成交量格子、`{id}.volume_pace`、`watchlist.volume_pace`，包含：
  - 資料中斷 5 分鐘以上重新暖機。
  - 排除集合競價那一分鐘。
  - 開啟、中斷、新交易日後 15 分鐘不輸出。
  - 基準去掉最高 10%，並乘上雜訊修正 `min(1, 0.7/d)`。
  測試要涵蓋：與報價頻率無關、暖機、集合競價排除、雜訊修正、`volume_is_ticks` 與成交量同算法。
- [x] **事件與備援**：
  - `crates/bindings` 的事件規則新增選填 `hold`（例如 `"2m"`，條件要連續成立這麼久才觸發），沿用既有 `rearm` 與冷卻。
  - 依你在 PR #97 的建議，資料中樞在備援切換或切回時通知訊號引擎，重設該標的的量能（例如 `SignalEngine::reset_volume`）。
  - PR #101 的審查意見：
    - `is_ticks` 與視窗內既有資料不同時先重設，不混用報價次數與成交量。
    - 換來源的重設要回到 `NoData`，收到 `volume_delta` 才進入暖機；否則切到沒有成交量的來源會一直顯示「暖機中」。
    - 基準量為 0（幾乎沒有成交）要有自己的狀態，不回報成暖機中。
    - `crates/bindings/src/codebook.rs` 的測試範例由 `volume_ratio` 改為 `volume_pace`。
  - 主題的預設綁定與爆量事件由 claude 在第三階段加入，你不用改 `themes/`。
- [x] **設定介面**：
  - 標的列表每檔顯示量能狀態：「暖機中」「無成交量資料」或目前倍數。
  - `volume_is_ticks` 的標的顯示「活躍度（報價次數）」。
  - 字串放 `locales/`，五個語系都要有。
  - 附截圖。
- [x] 更新 `docs/design.md` 的「標準訊號」：`volume_ratio` 換成 `volume_pace`。另外提醒 claude 同步線上設計文件。

### 已完成：五款會動的內建主題（W08h）

**已於 2026-12-17 由 claude 完成，不必再做；從下面的 A 系列與交接紀錄最新一筆的「下一步」接手。** 規格見[優先工作單](WORK-2026-12-17-living-themes.md)：星夜湖畔、螢光池、旅人、黃昏田野、深海礁岩，每款都要有專屬的即時動態。並先重做現有的韭菜田與水族箱，讓主體融入底圖。

### A1 韭菜與魚接進主題（W08g）

依 [WORK-2026-12-16-sprites.md](WORK-2026-12-16-sprites.md) 的階段 3，改由 antigravity 實作。可改：`themes/leek-field/`、`themes/aquarium/`。

- [ ] 先開韭菜的 PR，再開水族箱的 PR。
- [ ] 符合該工作單「階段 3 與 5」的全部完成條件，附五種解析度與漲、平、跌截圖，水族箱另附魚轉身的連續畫面。
- [ ] human 在桌布上認可後，才做階段 4 的其餘素材。

### A2 永豐的設定畫面（W09）

可改：`apps/desktop/src/`、`locales/*/settings.json`。規格見 [ipc.md](../contracts/ipc.md)「永豐本機服務」。

- [ ] `needsSecret` 為真時多一個 Secret 欄位，兩欄一起送出、一起清空；完成後移除 `canEditKey` 的暫時條件。
- [ ] 先顯示來源網址與大小，按下同意才安裝；顯示進度；可移除。
- [ ] 各種 `problem` 有五語系指引；`unreachable` 顯示 `programPath` 與防護軟體排除方式。
- [ ] 說明只申請行情權限的 Key。清單出現 `service_not_installed` 時連到安裝畫面。

### A3 系統匣與老闆鍵（W10，已完成）

可改：`apps/desktop/src-tauri/`、`apps/desktop/src/`、`docs/contracts/ipc.md`。分兩個 PR。

- [ ] 系統匣：開啟設定、開關桌布、結束。關閉設定視窗後桌布繼續執行；只有「結束」才會結束程式，且結束後不留下桌布視窗或背景程式。
- [ ] 老闆鍵：全域快捷鍵可自訂，100 毫秒內送出 `freeze`；與其他程式衝突時告訴使用者；重新啟動後仍有效。預設名稱與提示不得透露用途。

### A4 映射密碼本（W09）

- [ ] 核心實作契約中的 `get_bindings`、`set_bindings`：驗證輸入、拒絕不存在的參數、原子寫入、損壞時回到預設值。
- [ ] 介面接上核心，可還原預設；修改後桌布立即反映。

### A5 圖層主題與長時間測試（W08）

- [ ] 修正 `layered-scene` 在直式螢幕被縱向拉長。
- [x] 長時間執行的記憶體與 CPU：由 claude 在 W25 以九款主題輪播量測。

### A6 設定介面的無障礙（W09）

- [ ] 只用鍵盤可完成所有操作，焦點清楚，欄位有標籤，狀態變化可被讀出。
- [ ] 深淺色對比達 WCAG AA；五語系在 960×640 不溢出。

### A7 連線狀態與備援（W02）

可改：`crates/` 的資料中樞、`apps/desktop/src-tauri/`。

- [ ] 送出契約中的 `data://health`，介面顯示正常、延遲、中斷。
- [ ] 主要來源中斷時切到備援，恢復後切回，避免反覆切換。測試涵蓋限流、逾時與斷線。

### A8 交易所行事曆（W04）

- [ ] 台股、美股、加密貨幣與 OANDA 商品的時段、假日、時區與日光節約；休市時桌布平靜，不誤判為斷線。
- [ ] 假日資料註明官方來源與更新方式；年度資料用完時不得當機。

### A9 其餘資料源（W03）

一個資料源一個 PR，順序：Coinbase、證交所與櫃買 OpenAPI、Alpaca、OANDA、富果、CoinMarketCap。

- [ ] 動工前重讀 [data-sources.md](../data-sources.md) 與該資料源的官方條款；條款有疑問就標 `HUMAN`，不要自行判定。
- [ ] 參照 `finnhub.rs` 與 `gold_api.rs` 的作法：Key 包在 `Secret`、限流、重試、逾時、錯誤不含 Key。測試用本機假伺服器，不連真實服務。

### A10 插畫主題的圖層（W08c）

已併入最優先項目 W08h，不另外做。

### A11 工坊作品設為桌布（W18）

- [ ] 圖層工坊的作品可儲存並套用到桌布；沿用核心既有的圖層驗證，重新啟動後仍在。

### A12 打包（W12）

決策 0017 已核准，實作改列 C1、C2。
