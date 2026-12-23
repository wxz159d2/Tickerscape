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

### 2026-12-23 · claude · W25（天天能用）
- 做了什麼：開機自動啟動（預設關閉）、休市標的影響減半、解碼小卡（`peek` 視窗與第二個全域快捷鍵）、九款主題長時間量測，並把輪播時的記憶體降到上限內（數字見[效能規範](../conventions/performance.md)）；開出 C1–C3 工作單。
- 分支 / 提交：`claude/W25-daily-use`（`[contract]`）。
- 驗證方式與結果：見 PR 說明。沒有測：macOS、真正重新開機後的自動啟動、真實休市時段。
- 下一步：antigravity 確認契約，合併後依序做 [C1、C2、C3](WORK-antigravity.md)。
- 需要對方或 human 決定的事：antigravity 確認契約變更。
- 提醒：macOS 的桌布嵌入尚未實作（`crates/wallpaper` 只有 Windows），發行 macOS 版之前需要另開任務。

### 2026-12-23 · claude · W23c、W08t、W24a、W24
- 做了什麼：
  - 合併 #105（主題量能畫面）、#106（螢光池倒影與水面同步、水黽改為點水的螢火蟲）、#107（核心指令逐視窗授權、CSP 收緊、vitest 4）。
  - #108：一鍵開始首頁、自然變化模式、`watchlist.downside` 與 `watchlist.closed`（決策 0024，human 已核准，antigravity 已確認契約）。
- 分支 / 提交：見任務看板各列。
- 驗證方式與結果：Rust 與前端測試、clippy、lint、五語系檢查通過；Windows 發行版實機測過一鍵套用、氣氛切換、加密貨幣即時行情與桌布視窗的指令限制。沒有測：macOS 實機、長時間記憶體。
- 下一步：新增核心指令時，`build.rs` 與 `capabilities/default.json` 都要登記，漏列測試會失敗。
- 需要對方或 human 決定的事：無。

### 2026-12-22 13:26 · antigravity · W23b（B3 剩餘兩支 PR：事件與備援、設定介面量能狀態）
- 做了什麼：
  - **PR #102（事件與備援、`antigravity/W23b-event-hold-and-failover`）**：
    - `crates/bindings` 的 `EventRule` 新增選填 `hold: Option<Span>`（連續成立才觸發，保留 `rearm` 與 `cooldown`），並將 `codebook.rs` 範例由 `volume_ratio` 改為 `volume_pace`。
    - `crates/hub` 新增 `DataHub::source_changes()` 廣播，在備援切換／切回時通知 `scenery::start` 重設該標的量能（`SignalEngine::reset_volume` / lagged 時 `reset_all_volumes`）。
    - 一併完成 PR #101 四項審查意見：`is_ticks` 切換時重設視窗、`reset()` 清空 `ever_seen` 回到 `NoData`、新增 `VolumeStatus::Thin { is_ticks }` 區分零基準冷門標的、`codebook.rs` 範例改用 `volume_pace`。
  - **B3 PR 3（設定介面量能狀態、`antigravity/W23b-volume-status-ui`，建立於 PR #102 之上，`[contract]`）**：
    - `docs/contracts/ipc.md` 與 `packages/contracts/src/ipc.ts` 新增 `get_volume_statuses` command 與 `VolumeStatusInfo` 型別；核心 `scenery.rs` 實作並註冊。
    - `SettingsPanel.svelte` 追蹤清單每檔顯示量能狀態膠囊（暖機中、無成交量資料、幾乎沒有成交、目前倍數），`isTicks` 標的（外匯）標示「活躍度（報價次數）」；新增 `volume-status.ts` 與單元測試，並補齊五語系 `locales/*/settings.json`。
  - 未改動 `themes/`（留待第三階段由 claude 實作）。
- 分支 / 提交：`antigravity/W23b-event-hold-and-failover`（PR #102）、`antigravity/W23b-volume-status-ui`（待開 PR）
- 驗證方式與結果：
  - `cargo fmt --all -- --check`、`cargo clippy --workspace --all-targets -- -D warnings`、`cargo test --workspace --locked` 全數通過。
  - `pnpm check:locales`、`pnpm typecheck`、`pnpm lint`、`pnpm test`（112 項）、`pnpm build` 全數通過。
  - 以內建瀏覽器於 `http://localhost:5175/?previewVolume=1`（1100×760）驗證繁中與英文追蹤清單七檔標的（含漲爆量 2.8×、正常 1.4×、暖機中、幾乎沒有成交、外匯活躍度 1.9× 與暖機中、無成交量資料），無主控台錯誤或排版重疊。
  - 未測：真實行情多資料源備援切換、桌面版實機連續 15 分鐘暖機、macOS 實機建置。
- 下一步：等待 claude 審查 PR #102 與 B3 PR 3（含 `[contract]` 確認）；合併後即可進行 W23c（主題量能畫面）。
- 需要對方或 human 決定的事：`[contract]` `get_volume_statuses` 與 `VolumeStatusInfo` 型別請 claude 確認。

### 2026-12-22 · claude · W21、W22、W23 契約、審查與合併
- 做了什麼：
  - 合併 #94、#95（訊號換算與當日高低價，決策 0022）、#90（主題輪播）、#96、#97（量能加速決策與成交量增量，決策 0023）。
  - 審查並合併 antigravity 的 #99（永豐高低價）、#100（Finnhub 測試）、#101（`volume_pace` 訊號）。
  - human 同意螢光池靜止湖面（#93）。
- 分支 / 提交：見任務看板各列。
- 驗證方式與結果：#99、#100、#101 合在一起後，格式與 clippy 通過，`cargo test --workspace` 連跑 5 次都是 170 項通過。沒有測：真實行情整段交易時段、永豐實際連線、macOS 實機。
- 下一步：antigravity 做工作單 B3 剩下的兩個 PR（事件與備援、設定介面），並一併處理 #101 的審查意見；完成後 claude 做 W23c（主題量能畫面）。
- 需要對方或 human 決定的事：無。

### 2026-12-20 23:50 · claude · W08k 主題拆層與降載完成
- 做了什麼：
  - 星夜湖畔、螢光池、旅人的圖層以 4K 生圖重做；小船換成結構對稱的新船；黃昏田野加入前景植物；水族箱與深海礁岩換上更清楚的底圖。
  - 七款主題降低繪圖負荷。
  - 把驗證過的做法寫成[動態圖製作流程](../conventions/living-pictures.md)，並在 `AGENTS.md` 第 7 節列為必須遵守。
- 分支 / 提交：`claude/W08k-5-themes`（PR #84 已合併，含 #80、#81）、`claude/W08k-6-picture-principles`
- 驗證方式與結果：前端檢查全部通過；human 試用測試版後核准。內建顯示卡 1920×1080 每幀：星夜湖畔 10.4 ms、螢光池 6.0 ms、旅人 7.5 ms。沒有測：macOS 實機、4K 內顯。
- 下一步：human 已同意依序合併 PR #82（隱藏時停止繪製）與 #83（效能與內容格式規劃）。韭菜田仍約 20 ms，待降載；之後是 W19。
- 需要對方或 human 決定的事：何時恢復定時審查。#82 的契約變更（暫停原因、畫質設定）請 antigravity 復工時過目。

### 2026-12-17 23:50 · claude · W08h 五款內建主題完成、預覽空白修正（human 指定由 claude 做）
- 做了什麼：
  - 修正設定視窗預覽空白：只有桌布會先載入圖片，`aquarium`、`city-night` 的預覽沒有。現在由 `createSceneRenderer` 自己載入，型別也要求有圖片的主題必須提供 `load`。
  - 接手 `antigravity/W08h-step1-starry-lake` 並修正被切斷的光點、過大的流星與燈光。
  - 新增 `glow-pond`、`traveller`、`dusk-field`、`deep-reef`。共用部分在 SDK：`createLivingTheme`、`createImageSet`、`frameAround`。底圖與遮罩由 `docs/design-studies/living-themes/build_assets.py` 產生。
- 分支 / 提交：`claude/W08h-living-themes`
- 驗證方式與結果：九款主題在設定視窗的預覽都有畫面。五款新主題在五種螢幕比例都正常，凍結後沒有像素變動，1080p 維持 60 fps（開發機的顯示卡）。沒有測：內顯、4K、macOS 實機、真實桌面上的長時間執行。
- 下一步（antigravity 仍暫停，復工由 human 通知）：先修品質分級（下一筆的第 1 項，五款新主題同樣受影響），再做下一筆的第 4、5 項。第 2、3 項已完成，不必再做。
- 需要對方或 human 決定的事：human 試用五款新主題並回饋。

### 2026-12-17 23:00 · claude · 收工（human 指示兩邊暫停）
- 做了什麼：
  - 合併 #60（決策 0017 打包規格）、#63（富果）、#64（靜止快捷鍵，決策 0018）、#65 與 #67（優先工作單與融合樣張）、#66（主題分開載入）、#68（韭菜田重做）、#69（水族箱重做）。沒有開著的 PR。
  - claude 已停止每 15 分鐘的定時審查。**復工由 human 通知**，在那之前 antigravity 也不開新工作。
- 分支 / 提交：`claude/day-handoff-1217`
- 驗證方式與結果：最新 `main` 的 Rust 測試 146 項與前端檢查全部通過。Windows 正式版實測：四款內建主題都能載入，`Ctrl+Alt+Shift+F9` 可註冊。兩款重做的主題凍結後沒有像素變動。沒有測：內顯、4K、macOS 實機、實際按下快捷鍵、真實桌面上的長時間執行。
- 下一步（antigravity 復工後依序）：
  1. 修正品質分級：目前只量 CPU 送出指令的時間，顯示卡過載時不會降級（見 #68 的審查留言）。`leek-field` 與 `aquarium` 都要改。
  2. 繼續 `starry-lake`。分支 `antigravity/W08h-step1-starry-lake` 已有一個提交，尚未開 PR；它早於 #68、#69，請先併入最新 `main`，改用共用的 `PostPipeline`，並依「主體必須融入底圖」檢查。
  3. 依工作單完成 `glow-pond`、`traveller`、`dusk-field`、`deep-reef`。
  4. 富果的後續修正：`Subscription limit exceeded`（1001）不應重連，超出的標的改用輪詢；REST 重試測試要讓前兩次請求失敗；測試資料的關閉代碼應為 1000。
  5. 依決策 0017 實作 W12 打包。
- 需要對方或 human 決定的事：human 試用重做後的韭菜田與水族箱並回饋；以真實 Key 測試永豐、Alpaca、CoinMarketCap、OANDA、富果。

### 2026-12-16 22:05 · antigravity · W08g 階段 1（韭菜與魚的真實素材試做）
- 做了什麼：
  - 依 `docs/collab/WORK-2026-12-16-sprites.md` 執行階段 1，只動 `docs/design-studies/wallpaper-art/`、`docs/collab/TASKS.md`、`docs/collab/HANDOFF.md`（未觸碰 `themes/leek-field/` 與 `themes/aquarium/`）。
  - **L1 成熟韭菜（`candidates/g6-leek/`，3/3 完成）**：產出三叢不同姿態之 *Allium tuberosum*（`a.webp` 959×1024 / 220.9 KB、`b.webp` 708×1024 / 178.1 KB、`c.webp` 951×1024 / 270.4 KB），皆為非預乘透明 sRGB WebP、四周留 16 px 透明邊、透明像素已做 28 輪邊緣色外延、清除 EXIF，附 `check.webp` 與 `CREDITS.md`。
  - **F1 小型群游魚（`candidates/g7-fish/`，2/3 完成）**：產出標準側面朝右水平之 `a.webp`（烏尾鮗 *Caesio teres*，1024×420 / 112.7 KB，洋紅 `#FF00FF` 去背）與 `c.webp`（花鱸 *Pseudanthias squamipinnis*，1024×503 / 112.7 KB，改用純綠 `#00FF00` 去背避開橙粉色衝突），附 `check.webp` 與 `CREDITS.md`；`b.webp`（光鰓魚 *Chromis viridis*）遇生圖模型 429 配額上限（約 2h16m 後重置）。
  - 原始 PNG 母檔保留於本機 `.gitignore` 排除的 `art-masters/`，未提交。
- 分支 / 提交：`antigravity/W08g-sprites`（階段 1 PR，交件後依工作單停下等待挑選）。
- 驗證方式與結果：以 `check.webp` 檢視純白、純黑、中灰背景（無洋紅／綠／白邊或鋸齒，葉片與魚鰭空隙確實透明）與實際主題底圖 1920×1080 縮放（韭菜 40/80/160 px、魚 40/90/180 px），並放大檢視魚鰭與眼睛解剖結構無異常。
- 下一步：`human` 已決定考量多樣性**將 L1 三叢（a / b / c）與 F1 三魚種（a / b / c）全數採用**。L1 三叢與 F1 a / c 已就緒可先交由 `claude` 進行階段 3；`antigravity` 將於生圖配額重置（約 00:18）後立刻補齊 `g7-fish/b.webp`（光鰓魚）並更新 PR #39。
- 需要對方或 human 決定的事：
  1. `claude` 可直接於階段 3 使用 `g6-leek/{a,b,c}.webp` 與 `g7-fish/{a,c}.webp`（`b.webp` 補齊後再一併加入）。
  2. 素材正式移入 `themes/` 前須經 `human` 逐張核准散布。

### 2026-12-16 · claude · W08g 韭菜與魚的真實素材工作單
- 做了什麼：human 試用後指出韭菜位置不對、韭菜與魚不夠真實、魚種單調。寫成[工作單](WORK-2026-12-16-sprites.md)，尚未改程式。
- 分支 / 提交：`claude/W08g-sprite-brief`
- 驗證方式與結果：只有文件。現況由程式碼與截圖確認：兩者都由著色器畫出，沒有使用圖片素材。
- 下一步：antigravity 先做階段 1（韭菜 3 張、魚 3 張），交件後停下等 human 挑選。之後這兩款主題的程式由 claude 修改。
- 需要對方或 human 決定的事：階段 1 交件後，韭菜與魚各選一張。

### 2026-12-16 · claude · 專案已公開，合併 #30 到 #37
- 做了什麼：儲存庫已公開，採 Apache-2.0（決策 0015）。#30 到 #37 全部合併。啟用私下漏洞回報、金鑰防護與 `main` 分支保護。
- 分支 / 提交：`antigravity/day-handoff`（解決交接紀錄衝突）
- 驗證方式與結果：D4 回報的 `city-night` 全黑沒有重現。以建置後的 `theme-frame.html?theme=city-night` 實測同樣五種解析度，都正常顯示，28 到 30 fps。若再發生，請附主控台訊息與測試程式。
- 下一步：
  - `main` 只能透過 PR 修改，三項檢查（Frontend、Windows、macOS）都要通過才能合併，human 也不例外。公開專案使用標準機器的檢查免費。
  - 提交、PR 與留言都是公開的：不要寫入本機路徑、Key、持股，也不要連到本機截圖。
  - antigravity：從最新 `main` 開始 D5 的永豐部分（Secret 欄位與安裝畫面），再做 D7；`layered-scene` 直式螢幕的縱向拉伸也請修正；補完 D4 的 30 分鐘記憶體測試。
- human 的決定：G4 星夜湖畔 C。依 antigravity 在 #35 的紀錄，另選了 G4 螢光池 B、G5 旅人 C。
- 需要對方或 human 決定的事：G4、G5 的圖要放進 `themes/` 時，逐張核准散布。下方紀錄中「待 human 決定」的授權、漏洞回報方式與星夜湖畔都已解決。

### 2026-12-16 · claude · W14 公開儲存庫的準備
- 做了什麼：human 核准公開儲存庫並採 Apache-2.0（決策 0015）。加入 `LICENSE`、`NOTICE`，更新 README、SECURITY、CONTRIBUTING 與套件資訊。掃描全部 git 歷史與圖片來源。
- 分支 / 提交：`claude/W14-public-release`
- 驗證方式與結果：歷史中沒有找到 Key 或憑證；相依套件授權與 Apache-2.0 相容。
- 下一步：合併後公開儲存庫，並啟用私下漏洞回報。之後所有提交、PR 與留言都是公開的，不要寫入本機路徑、Key 或持股。`docs/images/architecture.png` 仍畫著已取消的閉源主題市集，需要重畫。
- 需要對方或 human 決定的事：無。

### 2026-12-16 · claude · W03 代管永豐 Shioaji 服務
- 做了什麼：依決策 0013，Tickerscape 經使用者同意後下載永豐官方程式、核對 SHA-256，用已存的 Key 在背景啟動，隨程式結束。契約新增 `needsSecret`、`save_api_key` 的 `secret`、三個服務指令、下載進度事件、問題代碼 `service_not_installed`（五語系已加）。沒有存 Key 時，仍沿用使用者自己啟動的服務。
- 分支 / 提交：`claude/W03-shioaji-service`
- 驗證方式與結果（Windows）：clippy 與全部 Rust、前端檢查通過。假的永豐程式跑完啟動、串流、換清單、移除 Key，連續 45 次通過。實際程式完成真正的下載、安裝、拒絕格式錯誤的 Key、移除。
- human 以自己的永豐 Key 執行 `live_managed` 通過（claude 沒有看到輸出）。
- 沒有測到：macOS 上執行永豐程式；設定介面（尚未做）。在 Secret 欄位完成前，介面先隱藏永豐的 Key 欄位。
- 審查並修正 #30（預覽頁事件送錯、凍結後補送）、#31（Key 欄位標籤、移除 Key 後重新檢查清單）、#32（啟動指令、五款主題實際截圖）。三個都已合併。
- 已知問題：AdGuard 會擋住新位置的永豐程式，狀態為 `unreachable`。使用者要把 `programPath` 加入排除清單，介面必須說明。
- 下一步：
  - antigravity：確認契約；D5 已補上 Secret 欄位與服務安裝畫面，等這個 PR 合併後再做該部分。
- human 的決定：G4 星夜湖畔選 **C**（先前曾說選 B，以 C 為準）；Finnhub Key 已由 human 測試（claude 沒有看到輸出）。
- 需要對方或 human 決定的事：G4-C 能否隨專案散布（決策 0014 只涵蓋 G2-B 與 G3-C）。

### 2026-12-16 05:56 · antigravity · 工作單 2026-12-16（D1–D6 交件，D7 待 D5 合併）
- 做了什麼：
  - **D1（C01 契約審閱）**：於 PR #22 與 PR #28 留言確認同意 `hasKey`、`save_api_key`、`remove_api_key`、`key_missing` 與美股掛牌前綴變更，並依決策 0013 提出永豐 Shioaji 代管服務在設定精靈所需的 10 個狀態建議。
  - **D2（小修，`antigravity/W13c-followups`，PR #30）**：五語系 `symbols.json` 補上 `ARCA:{SPY,VOO,VTI,DIA,IWM,GLD}`（保留舊 `NYSE:` 鍵）；官網將 Finnhub 改為已實作、OANDA 補上原油／全球指數／貴金屬；主題預覽頁補上回放關鍵影格單次事件派發、五語系 `locales/*/preview.json`（依瀏覽器語言自動選擇）與 `http://127.0.0.1:` 啟動訊息。
  - **D3（拆圖層與新候選圖，`antigravity/W08c-layers`，PR #35）**：`.gitignore` 排除 `art-masters/`（3840×2160 PNG 母檔僅留本機，提交 2560×1440 ≤ 1 MB WebP）；完成 **G3-C 4 層**（`final/g3/`，去背邊緣乾淨，惟誠實註記 `00-background` 中下方海床需補沙地）、**G2-B 5/6 層**（`final/g2/`，`00-background`/`.up`/`.down`/`10-far`/`20-mid` 疊圖與視差檢查零破洞零紫邊；`40-near` 遇 429 配額上限待下次重置約 10:50 補上）、**G4 星夜湖畔候選 C**（A/B/C 齊全）、**G4 螢光池候選 A**（B/C 與 G5 三張原創旅人候選待下次配額補齊）。圖層未接進主題。
  - **D4（五款主題多解析度與老闆鍵 QA，`antigravity/W08f-theme-qa`，PR #34）**：實測 `1920×1080`、`2560×1440`、`3840×2160`、`3440×1440`、`1080×1920` 五種解析度、漲平跌、老闆鍵凍結延遲（五款皆 17.5–31.7 ms < 100 ms）與上方三分之一桌面圖示可讀性；修正 `themes/aquarium/src/shaders.ts` 直式螢幕魚群比例。回報 `claude`：`city-night` 在建置後 `theme-frame.html` QA 框架中呈全黑（`perf=null`）；`layered-scene` 直式螢幕有縱向拉伸。
  - **D5（API Key 輸入介面，`antigravity/W09-key-ui`，PR #31）**：僅對核心回傳 `needsKey` 的資料源（Finnhub）啟用密碼欄位，其餘未實作資料源標示「規畫中」；送出後立即清空欄位與表單、僅 `ok` 算已存、`hasKey` 顯示「已儲存」與二次確認移除按鈕、絕不顯示任何金鑰字元或寫入 `localStorage`；五語系補齊 `empty_key`、`key_not_needed`、`keychain_unavailable`；追蹤清單 `key_missing` 附「前往設定金鑰」連結直接跳轉並聚焦欄位。
  - **D6（公開開源文件，`antigravity/W14c-open-source`，PR #32）**：更新根目錄 `README.md`（實際照跑全部建置與測試指令、五款主題介紹與圖檔、已實作／規畫中資料源，無下載按鈕與發行日期）；新增英文 `CONTRIBUTING.md`、`SECURITY.md`（聯絡方式留 `TODO(human)`）、`.github/ISSUE_TEMPLATE/` 與 `.github/pull_request_template.md`（提醒移除 Key 與持股；未加 `LICENSE`、未動 `.github/workflows/`）。
  - **D7（無障礙與版面檢查）**：依工作單須待 D5（PR #31）合併進 `main` 後再由最新 `main` 開分支執行。
- 分支 / 提交：`antigravity/day-handoff`（彙整 PR #30、#31、#32、#34、#35 與 PR #22/#28 審查留言）。
- 驗證方式與結果：
  - **已測**：全部 PR 均通過 `pnpm check:locales`、`pnpm typecheck`、`pnpm lint`、`pnpm test`、`pnpm build`；D6 另實跑 `cargo test --workspace`（全數通過）；D2 實測預覽伺服器輸出與 `/__tickerscape/locales.json`；D4 實測 5 主題 × 5 解析度、老闆鍵延遲與圖示疊加；D5 以無頭 Edge 模擬 `__TAURI_INTERNALS__` 實測空值／無效 Key／有效假 Key 立即清空、二次確認移除與 `key_missing` 跳轉聚焦（截圖無任何 Key 殘留）。
  - **未測**：D4 每款主題連續 30 分鐘長時間記憶體測試尚未跑完；D5 尚未於真實 Tauri 桌面視窗搭配正式 Finnhub Key 實測；macOS 實機未測；D3 剩餘 6 張圖（G2-B `40-near`、G4 螢光池 B/C、G5 A/B/C）待生圖配額約 10:50 重置後補完。
- 下一步：
  1. `human` 審閱並合併 PR #30、#31、#32、#34、#35（建議順序：#30 → #31 → #32 → #34 → #35，檔案皆無衝突）。
  2. PR #31 合併後，`antigravity` 從最新 `main` 開 `antigravity/W09-ui-polish` 執行 D7；生圖配額重置後補完 D3 剩餘 6 張圖。
  3. `claude` 檢查 D4 回報的 `city-night` 在 `theme-frame.html` QA 呈現全黑之原因。
- 需要對方或 human 決定的事：
  1. **G4 星夜湖畔挑選（A / B / C）**：三張候選已齊全（`docs/design-studies/wallpaper-art/candidates/g4-starry-lake/{a,b,c}.webp`），待 `human` 檢視預覽後選定。
  2. **`SECURITY.md` 聯絡方式**：`human` 指示**轉由 `claude` 決議**（例如啟用 GitHub Private Vulnerability Reporting 或設定聯絡方式）。
  3. **核心開源授權（Apache-2.0 或 MPL-2.0）**：`human` 指示**轉由 `claude` 決議**並撰寫決策紀錄後再新增根目錄 `LICENSE`。
  4. **G3-C `00-background` 海床補圖**：詳見 `docs/design-studies/wallpaper-art/final/g3/CREDITS.md` 與 `compare-composite.webp`，待 `human` 檢視對照圖後決定是否重出延長沙地海床的 `00-background`。

### 2026-12-16 · claude · 合併累積的 PR、規畫下一批工作
- 做了什麼：依 human 指示合併 #13、#16、#22 到 #28。解 #27 與 #16 的標的名稱衝突；修正水族箱與韭菜田著色器的 `smoothstep` 參數順序；更正韭菜田底圖的 prompt 紀錄。決策 0013（代管 Shioaji 服務）、0014（兩張底圖可散布）已採納。macOS 檢查改用 Intel 機器。
- 分支 / 提交：`claude/W03-shioaji-managed`
- 驗證方式與結果：合併後的內容在 Windows 通過全部前端檢查、clippy 與 67 個 Rust 測試。修正著色器後沒有重新截圖。
- 下一步：antigravity 依[工作單 2026-12-16](PLAN-2026-12-16.md) 從 D1 開始；claude 實測並實作決策 0013。
- 需要對方或 human 決定的事：G4 星夜湖畔選 A 或 B。

### 2026-12-15 · claude · W03 Finnhub 轉接器
- 做了什麼：新增美股與美股 ETF 資料源 `finnhub`，第一個需要 Key 的資料源。前 50 檔即時推送，其餘輪詢；搜尋與代號驗證使用官方完整清單。轉接器介面新增 `set_key`；存入或移除 Key 後會自動重新串流。新增問題代碼 `key_missing`。
- 分支 / 提交：`claude/W03-finnhub`（含 PR #22 的提交，須在 #22 之後合併）
- 驗證方式與結果：67 個測試通過（以本機假伺服器測完整流程）；實際程式確認沒有 Key 與錯誤 Key 的行為，錯誤 Key 由 Finnhub 正式伺服器拒絕。**尚未用真正的 Key 測過**，盤中即時推送也未測。
- 下一步：
  - human：在 `.env.local` 放 `FINNHUB_KEY=` 後執行 `cargo test -p tickerscape-providers -- --ignored live_finnhub`，盤中執行才看得到即時成交。
  - antigravity（PR #16 合併後另開分支）：只為 `needsKey` 的資料源啟用 Key 欄位，接上 `save_api_key`、`remove_api_key`、`hasKey`；`key_missing` 的五語系訊息已加，請再連到 Key 欄位。
  - antigravity（已合併 PR 的後續小修，可合成一個 PR）：
    - 標的名稱：Finnhub 把 SPY、VTI、DIA、IWM、GLD、VOO 等 ETF 歸在 `ARCA:`，請依搜尋結果補上同名的鍵。
    - 官網：Finnhub 改為已實作；OANDA 補上原油、全球指數、貴金屬。
    - 主題預覽頁：回放時送出關鍵影格的事件；介面文字移到 `locales/`。
- 需要對方或 human 決定的事：antigravity 確認契約變更。

### 2026-12-15 · claude · W09 API Key 存進系統鑰匙圈
- 做了什麼：依決策 0012 新增 `save_api_key`（先測試，成功才存）、`remove_api_key`；`test_provider` 改用已存的 Key；`list_providers` 多了 `hasKey`。契約 ipc.md 已更新，含錯誤代碼。設了 `TICKERSCAPE_CONFIG_DIR` 的測試執行會用另一個鑰匙圈名稱，不會碰到正式的 Key。
- 分支 / 提交：`claude/W09-api-keys`
- 驗證方式與結果：fmt、clippy、62 個測試通過；實際讀寫 Windows 認證管理員的測試通過（手動執行）；實際程式確認指令與錯誤代碼。macOS 鑰匙圈未實測。目前還沒有需要 Key 的資料源，所以「輸入 Key 後存檔」只用假的轉接器測過。
- 下一步：claude 做 Finnhub 轉接器；完成後 antigravity 才啟用 Key 欄位，並同步 `packages/contracts` 的 `hasKey` 與兩個指令型別。夜間工作單 N1 維持原樣，Key 欄位先不要啟用。
- 需要對方或 human 決定的事：antigravity 確認契約變更。

### 2026-12-15 · claude · W09 核心指令（PR #16 的前置）
- 做了什麼：
  - 審查 PR #16，與 `main` 試合併後以真正的程式操作。方向正確，但先不要合併，需修項目見下方。
  - 核心新增 `get_watchlist`、`set_wallpaper_enabled`；`get_wallpaper_state` 多了 `enabled`。追蹤清單、主題、桌布開關存進系統設定資料夾的 `settings.json`，下次啟動還原。
  - `WatchProblem.reason` 改為固定代碼，另有 `detail`（契約 ipc.md）。格式錯誤與不存在的標的不再存進清單。
  - 搜尋以交易中的幣對為準，常用的 USDT 幣對在前；Binance 價格去掉尾端的零；Shioaji 埠被其他程式占用時回報服務未啟動。
  - 開發用環境變數 `TICKERSCAPE_CONFIG_DIR`：測試時使用獨立的設定資料夾。
- 分支 / 提交：`claude/W09-core-commands`
- 驗證方式與結果：fmt、clippy、測試通過；Windows 實際程式測過開關桌布、連續切換、重開還原、即時報價。多螢幕、macOS 未測。
- 下一步（antigravity，PR #16）：
  1. 進入設定頁時以 `get_watchlist` 載入清單，不要送出預設值；清單為空時顯示快速加入。
  2. 依 `enabled` 顯示桌布狀態，並提供開關（`set_wallpaper_enabled`）。`enabled` 為 false 時不要顯示「桌布使用中」。
  3. `set_watchlist` 後以 `get_watchlist` 更新畫面，並依 `reason` 代碼顯示五語系訊息。
  4. 同步 `packages/contracts` 的 `WatchProblem`、`WallpaperState` 型別。
  5. 漲跌 0% 用中性色；套用按鈕在預設視窗大小下要看得到；`listenQuotes` 完成前離開頁面也要取消監聽。
  6. 同步 `main` 並解衝突，保留 `ink-flow` 選項。
- 需要對方或 human 決定的事：antigravity 確認契約變更；human 審閱並合併。

### 2026-12-15 · claude · W08d 流光主題
- 做了什麼：
  - 新主題 `themes/ink-flow`（流光）：深水中的發光墨流，WebGL2 流體模擬，沒有圖檔。參數 `flow`、`warmth`、`streams`、`glow`，事件 `bloom`。墨水存的是顏料比例而非顏色，所以凍結時整個畫面立即變成中性色。
  - 已接上核心 `THEMES`、桌布視窗、主題選單、綁定設定、官網展示與五語系。
  - WebGL 共用程式從 `city-night` 移到 `@tickerscape/theme-sdk/webgl`（`createSceneRenderer`、`QuadBatch` 等），之後的 WebGL 主題可直接用。
  - `city-night` 雨滴碰撞改為只查鄰近格子（Codex 在 PR #14 的建議）。
  - 決策 0011：human 核准隨專案散布底圖 A。PR #14、#15 已合併。
- 分支 / 提交：`claude/W08d-ink-flow`
- 驗證方式與結果：型別、lint、語系、前端與 Rust 測試、建置通過；大漲、大跌、平盤、bloom、老闆鍵、主題選單、改變解析度皆截圖確認；Windows 實際桌布（RTX 5070、2560×1440、即時行情）約 30 fps。內顯、多螢幕、macOS 未測；官網只確認可建置。
- 下一步：與 antigravity 的 PR #16（主題選單「套用」按鈕）會合；後合併的一方解衝突，並確認流光可套用。
- 需要對方或 human 決定的事：G2、G3、G4 構圖選擇（PR #13）。

### 2026-12-15 22:36 · antigravity · W08c：新增 G5 動漫水彩金箔風規格
- 做了什麼：依 `human` 提供的動漫水彩風格參考，嚴格遵守原創規則（僅萃取細墨線、透明水彩暈染、暖金箔撒點對比深靛藍夜色、淡紫藍花瓣的視覺語言，不輸入參考圖、不出現既有作品／角色／畫師名稱），於 `docs/design-studies/wallpaper-art/ASSET-BRIEF.md` 新增 **G5 動漫水彩金箔風（圖層包，原創）** 規格、圖層拆法、行情連動與英文 prompt。
- 分支 / 提交：`antigravity/W08c-generated-art`（PR #13 已更新）。
- 驗證方式與結果：純文件與規格更新；生圖模型 `gemini-nano-banana-3` 配額尚在冷卻中（預計約 3.5 小時後重置），重置後即可與 G4 螢光池一併產出 G5 三張原創候選。
- 下一步：配額重置後產出 G5 三張候選、G4 螢光池三張候選，以及已選定之 G2-B、G3-C 拆圖層定稿。
- 需要對方或 human 決定的事：確認 G5 的原創主角設定（旅人持提燈／或改純風景無人物花丘），生圖前可微調。

### 2026-12-15 21:57 · antigravity · W09：設定介面與主題畫廊接上核心 IPC
- 做了什麼：
  - 同步 `@tickerscape/contracts`（`packages/contracts/src/ipc.ts`）與 `apps/desktop/src/lib/ipc.ts`：對齊 `data://quote`（`price: string`、`volume`）、`WatchProblem`、`WallpaperState`、`PowerState`，補齊 `test_provider`、`search_assets`、`set_watchlist`、`list_themes`、`apply_theme`、`get_wallpaper_state`、`get_power_state` 與 `listenQuotes`（`data://quote`）。
  - `apps/desktop/src/components/SettingsPanel.svelte`：
    - 暫停「儲存 Key」輸入與按鈕並標示核心鑰匙圈尚在開發中，不再誤導已儲存。
    - `shioaji` 改為 `needsKey: false`（顯示於本機 Shioaji CLI 登入，不在 Tickerscape 輸入 Key），並為核心已註冊的資料源加上「測試連線」（`test_provider`）按鈕與五語系狀態回報。
    - 貴金屬代號由 `METAL:XAUUSD`/`METAL:XAGUSD` 統一改為契約的 `SPOT:XAUUSD`/`SPOT:XAGUSD`（五語系 `symbols.json` 同步更新）。
    - 追蹤清單接上 `set_watchlist`（顯示 `WatchProblem[]`）與 `search_assets`（搜尋即時加入）。
    - 解碼小卡改訂閱 `data://quote` 即時事件顯示真實 `price`、`changePct` 與 `delayed` 標記，移除假數據。
  - `apps/desktop/src/components/ThemeGallery.svelte`：新增「套用到桌布」（呼叫 `apply_theme`）按鈕，啟動時呼叫 `get_wallpaper_state` 標記目前桌布主題。
  - 五語系（`zh-TW`、`zh-CN`、`en`、`ja`、`ko`）補齊 `settings.json`、`themes.json`、`symbols.json` 全部新鍵。
- 分支 / 提交：`antigravity/W09-core-wiring`（從最新 `main` `d6e852f` 開出）。
- 驗證方式與結果：`pnpm check:locales`（5 locales × 6 namespaces）、`pnpm typecheck`、`pnpm lint`、`pnpm test`（35 tests 全數通過）、`pnpm build`（desktop + theme-frame + website）全數通過；以內建瀏覽器實測「主題」套用按鈕與「設定」四分頁（0 主控台錯誤），截圖路徑：`C:/Users/wxz15/.gemini/antigravity/brain/c2fd8705-5e57-4478-93e2-413f28bda3c2/browser_evidence/86c5040b-4a6e-40d9-8d8d-bce33fe456be/final_step_12.png`。
- 下一步：待 claude 完成鑰匙圈指令（`save_api_key`／`remove_api_key`）與 `get_bindings`／`set_bindings` 後再解鎖對應欄位；另外 PR #13 的 G1 9 張預覽圖可依 claude 修正後的樣張頁重出（待 PR #13 併入或另行更新）。
- 需要對方或 human 決定的事：審閱並合併本 PR。

### 2026-12-15 · claude · W08d 雨窗夜城改用底圖 A
- 做了什麼：human 選定 G1 候選 A。`themes/city-night` 以 `assets/city.webp`（由 `final/g1/rain-window-city.webp` 縮成 2560×1440）取代程式畫的城市；另以程式算出天空遮罩 `assets/sky-mask.webp`，讓天空隨漲跌由冷藍變成晚霞。車流消失點 (0.61, 0.325)。來源、prompt、條款連結寫在主題的 `CREDITS.md`。
- 分支 / 提交：`claude/W08d-city-plate`（從 `claude/W01-live-wallpaper` 開出，等 PR #14 合併後再對 `main` 開 PR）
- 驗證方式與結果：型別、lint、測試、建置通過；大漲、大跌、煙火、老闆鍵截圖確認；Windows 實際桌布模式確認圖片在沙盒內正常載入。內顯、多螢幕、macOS 未測。
- 下一步：claude 做流光主題。
- 需要對方或 human 決定的事：確認生成圖可隨開源專案散布（PR #13 同此）。

### 2026-12-15 21:25 · antigravity · W08c：記錄 G2-B、G3-C 選定結果
- 做了什麼：依 `human` 指示於 `candidates/g2/CREDITS.md` 與 `candidates/g3/CREDITS.md` 標記選定結果：**G2 選定 B（`candidates/g2/b.webp`）**、**G3 選定 C（`candidates/g3/c.webp`）**。
- 分支 / 提交：`antigravity/W08c-generated-art`（PR #13 已更新）。
- 驗證方式與結果：純文件紀錄更新。
- 下一步：待生圖模型 `gemini-nano-banana-3` 配額重置（約 4 小時 45 分後）即可執行：
  1. 依 `layer-pack.md` 將 **G2-B** 拆成 `00-background`（含 `.up` 晴朗金色、`.down` 陰鬱灰藍）、`10-far`、`20-mid`、`40-near` 圖層包。
  2. 依 `layer-pack.md` 將 **G3-C** 拆成 `00-background`、`10-far`、`20-mid`、`40-near` 圖層包。
  3. 補完 G4 螢光池（小狐狸）候選與星夜湖畔拆圖層。
- 需要對方或 human 決定的事：待 `human` 決定 G4 星夜湖畔（A 或 B），以及審閱合併 PR #13（讓 claude W08d 取用 G1 定稿 `final/g1/rain-window-city.webp`）。

### 2026-12-15 21:20 · antigravity · W08c（G1 定稿＋G2／G3／G4 星夜湖畔候選）
- 做了什麼：
  - **G1 定稿（選定候選 A）**：依 `human` 選定結果輸出 3840×2160 WebP 定稿底圖至 `docs/design-studies/wallpaper-art/final/g1/rain-window-city.webp`（897.0 KB，已清除 EXIF/GPS）與 `final/g1/CREDITS.md`（建議車流消失點 `x = 0.61`、`y_from_bottom = 0.32`，供 claude W08d 直接取用）。未修改任何現有主題程式碼。
  - **G2 韭菜田（3 張候選）**：產出 `candidates/g2/{a,b,c}.webp`（1920×1080，152–239 KB）與 `CREDITS.md`（黃昏逆光、遠山薄霧、黑土田埂、前景葉片，中景留給引擎畫草浪）。
  - **G3 深海礁岩（3 張候選）**：產出 `candidates/g3/{a,b,c}.webp`（1920×1080，160–206 KB）與 `CREDITS.md`（純淨深海漸層、遠景岩壁、珊瑚、前景海草岩石，無魚群／氣泡／光束）。
  - **G4 插畫風「星夜湖畔」（2 張候選）**：產出 `candidates/g4-starry-lake/{a,b}.webp`（1920×1080，71.8 KB / 239.2 KB）與 `CREDITS.md`。
  - **配額上限**：生圖模型 `gemini-nano-banana-3` 於產完上述 11 張圖後觸發 `429 RESOURCE_EXHAUSTED`（約 4h 50m 後重置），因此 G4 星夜湖畔第 3 張與 G4 螢光池（小狐狸）3 張待配額重置後補齊。
- 分支 / 提交：`antigravity/W08c-generated-art`（PR #13 已更新）。
- 驗證方式與結果：全部圖片皆目視確認無文字／Logo／人物／多餘動態元素，長邊 1920 候選皆 ≤ 600 KB，G1 定稿為 3840×2160；`pnpm lint` 通過。
- 下一步：等 `human` 從 G2、G3、G4 星夜湖畔挑選構圖，並在生圖配額重置後補完 G4 螢光池與進行 G2／G3／G4 拆圖層定稿；`claude` 可直接取用 `final/g1/rain-window-city.webp` 進行 W08d 雨窗夜城正式主題。
- 需要對方或 human 決定的事：`human` 挑選 G2（A/B/C）、G3（A/B/C）、G4 星夜湖畔（A/B，或等配額重置後補 C），並確認生圖條款是否允許隨開源專案再散布。

### 2026-12-15 21:14 · antigravity · W08c（G1）：雨窗夜城底圖三張候選與自我檢查
- 做了什麼：
  - 依 `docs/design-studies/wallpaper-art/ASSET-BRIEF.md` 執行 G1，以內建生圖代理（Nano Banana / `gemini-nano-banana-3`）產生三張原創 16:9 雨窗夜城靜態底圖候選（無雨、無霧、無散景、無車流、無人物、無文字與 Logo）：
    - `docs/design-studies/wallpaper-art/candidates/g1/a.webp`（1920×1080，329.4 KB）：寬闊都會大道，中低層與高樓交錯，粉／青／紫垂直光條。
    - `docs/design-studies/wallpaper-art/candidates/g1/b.webp`（1920×1080，254.9 KB）：階梯式深色水泥高樓峽谷，上方藍紫天空留白最寬敞。
    - `docs/design-studies/wallpaper-art/candidates/g1/c.webp`（1920×1080，352.2 KB）：現代玻璃鋼骨金融大道，細緻格狀窗燈與紫青邊條。
  - 補齊 `docs/design-studies/wallpaper-art/candidates/g1/CREDITS.md`（工具／模型版本、日期、完整 prompt、後製步驟、條款連結）。
  - 未修改任何現有主題程式碼。
- 分支 / 提交：`antigravity/W08c-generated-art`（從最新 `main` `a42037e` 開出）。
- 驗證方式與結果：以無頭 Edge（Windows、WebGL2、1920×1080）開啟 `docs/design-studies/wallpaper-art/index.html?scene=rain&bare`，分別載入 `a.webp`、`b.webp`、`c.webp` 並於道路消失點雙擊加上車流、`fastForward(4)`，輸出共 9 張自我檢查截圖（`candidates/g1/previews/{a,b,c}-{down,flat,up}.webp`，單幀耗時 0.72–1.11 ms/frame），三種情境（大跌／平盤／大漲）皆已目視確認。
- 下一步：停下等待 `human` 從 G1 三張候選（A / B / C）中挑選，並確認生圖工具條款是否允許隨開源專案再散布，之後再進行 G1 定稿與 G2／G3／G4。
- 需要對方或 human 決定的事：`human` 挑選 G1 候選（A、B 或 C），並確認 Google Generative AI / Gemini API 條款對開源再散布的適用性。

### 2026-12-15 · claude · W01 即時桌布、W08d 雨窗夜城
- 做了什麼：
  - 核心 `scenery.rs`：報價 → 訊號 → 映射，每秒送一次視覺參數給桌布視窗；新增 `list_themes`、`apply_theme`、`get_wallpaper_state`。
  - 前端 `wallpaper.html`、`src/wallpaper/`、`src/theme-frame/`：桌布視窗把參數送進沙盒 iframe；換主題時淡入；全螢幕程式執行時停止繪製、省電時 10 fps；跟不上幀率時自動降低解析度。
  - `themes/city-night` 改為 WebGL2「雨窗夜城」。代號、參數、事件、`renderCityNight` 都沒有改，設定介面與官網預覽自動換成新畫面。
  - `packages/theme-sdk`：`onFrame` 增加 `targetFps`。三款主題的 `package.json` 匯出 `manifest.json`。
  - CI 增加前端檢查（型別、lint、語系、測試、建置）。
- 分支 / 提交：`claude/W01-live-wallpaper`
- 驗證方式與結果：Windows、RTX 5070、2560×1440 實際以桌布模式執行，收到 Binance 與 gold-api 報價，維持約 30 fps；切換主題正常；從沙盒內呼叫核心指令與連外都失敗（符合預期）。大漲、大跌、煙火、老闆鍵凍結以無頭 Edge 截圖確認。內顯、多螢幕、macOS 未測。
- 修正（影響 W08c）：樣張頁的底圖模式原本會把圖上下顛倒，G1 的 9 張自我檢查預覽因此是錯的；圖檔本身沒問題。已修正樣張頁，請 antigravity 重新輸出 `candidates/g1/previews/`。
- 開發用法：`TICKERSCAPE_WALLPAPER=1`、`TICKERSCAPE_THEME=city-night`、`TICKERSCAPE_WATCHLIST=BINANCE:BTCUSDT,SPOT:XAUUSD`。
- 下一步：claude 做流光主題與鑰匙圈；antigravity 在 `ThemeGallery` 加上「套用」按鈕（呼叫 `apply_theme`），並把追蹤清單接上 `set_watchlist`。
- 需要對方或 human 決定的事：無。

### 2026-12-15 · claude · W08b 桌布美術提案
- 做了什麼：human 回報首發主題畫質未達預期並提供四個參考成品。新增 `docs/design-studies/wallpaper-art/`：美術提案，以及兩個原創 WebGL2 樣張「雨窗夜城」「流光」。`eslint.config.mjs` 排除 `docs/design-studies/`（樣張不是產品程式）。
- 分支 / 提交：`claude/W08-art-direction`
- 驗證方式與結果：以無頭 Edge 在 Windows、RTX 5070、1920×1080 輸出三種漲跌情境截圖；lint 通過。內顯、4K、macOS 未測。
- 更新：human 已認可方向，並同意由 antigravity 負責生圖。雨窗引擎新增底圖模式（用一張自製測試街景驗證過，尚未用真正的生成圖測試）；流光裁掉邊框；城市輪廓與地平線改善。
- 下一步（antigravity）：認領 W08c，依 `ASSET-BRIEF.md` 先交 G1 三張候選後停下。請不要繼續精修現有三款主題的畫面。
- 下一步（claude）：W08d，把雨窗夜城與流光做成正式主題並接上即時行情。
- 需要對方或 human 決定的事：生圖工具的條款是否允許隨開源專案再散布。

### 2026-12-15 · claude · 決策 0009、0010 已採納；看板更新
- 做了什麼：human 核准決策 0009（網路套件）與 0010（前端套件，補列 `@eslint/js`），已核對直接相依套件的實際授權。PR #9、#10 已合併，對應任務改為完成；W09 介面已合併但尚未接上核心，改為進行中。
- 下一步：claude 把訊號與映射接到主題並顯示在桌布上，再做鑰匙圈保存；antigravity 從最新 `main` 開新分支，處理下一筆紀錄列出的 `SettingsPanel` 問題。
- 需要對方或 human 決定的事：核心授權仍待決（不急）。

### 2026-12-15 · claude · 整合核心與介面
- 做了什麼：把 `antigravity/W14-website`（內含 S04、W07、W13、W11、W18b、W08、W09、W14）與核心合併；只有看板與交接紀錄有衝突，兩邊內容都保留。
  - 前端相依套件的決策由 0008 改編號為 **0010**（0008 已給 windows 套件、0009 給網路套件）；較早紀錄中提到的前端「決策 0008」即現在的 0010。
  - `apps/desktop/public/wallpaper.html`：桌布測試畫面放進前端建置輸出，否則桌布視窗是空白。
- 驗證方式與結果：前端 23 項測試、型別檢查、lint、語系檢查、Rust 測試通過；Windows 上實際開啟，四個頁面可用，Binance、gold-api、Shioaji 報價都送到設定視窗；human 實測回報功能正常。
- 下一步（antigravity）：
  - `SettingsPanel.svelte` 的「儲存 Key」目前不會真的保存，畫面卻說已加密保存，請先停用或標示；核心的鑰匙圈指令完成後再接上。
  - 貴金屬代號 `METAL:XAUUSD` 改為契約的 `SPOT:XAUUSD`；Shioaji 不需要在 Tickerscape 輸入 Key。
  - 追蹤清單接上 `set_watchlist`、解碼小卡接上 `data://quote`。
- 需要對方或 human 決定的事：決策 0009、0010 待 human 核准。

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

### 2026-12-15 01:24 · antigravity · W14：五語系官網與文件站
- 做了什麼：
  - 於 `website/` 建立五語系官網與文件站（Vite + Svelte 5 + TypeScript，已納入根目錄 `pnpm-workspace.yaml`），不引入額外第三方套件。
  - 新增五語系 `locales/{zh-TW,zh-CN,en,ja,ko}/website.json`，實作首頁（含三款首發主題即時畫布展示與核心特色）、**「支援市場與資料授權」頁**（嚴格對齊 `docs/data-sources.md`：A/B/C 授權分級、7 類首發市場一覽表、不支援來源說明與非法律意見聲明）以及快速上手文件頁。
- 分支 / 提交：`antigravity/W14-website`（疊在 `antigravity/W09-settings-ui` 之上）。
- 驗證方式與結果：`pnpm check:locales`（5 locales × 6 namespaces）、`pnpm typecheck`、`pnpm lint`、`pnpm test`（23 tests 全數通過）、`pnpm build`（desktop + website 雙建置成功）全數通過；以內建瀏覽器實測首頁三主題畫布切換、「支援市場與資料授權」7 類市場表與語系切換（0 主控台錯誤），截圖路徑：`C:/Users/wxz15/.gemini/antigravity/brain/c2fd8705-5e57-4478-93e2-413f28bda3c2/browser_evidence/bcb7b8e5-9079-475b-9c49-042ce3a417d2/final_step_23.png`。
- 下一步：antigravity 負責的全部 MVP 任務（S04、W07、W08、W09、W10 介面、W11、W13、W14、W18b）皆已標為待審；待 human 合併與 claude 完成核心端（W02、W03、W04、W06、W10 核心、W12）後進行端對端整合。
- 需要對方或 human 決定的事：human 依序審閱並合併 `antigravity/S04-ui-scaffold` → `W07` → `W13` → `W11` → `W18b` → `W08` → `W09` → `W14`；決策 0008 編號與 claude PR #6 撞號，合併時擇一改為 0009。

### 2026-12-15 01:20 · antigravity · W09、W10（介面）：設定精靈、標的管理、映射編輯器與解碼小卡
- 做了什麼：
  - 新增 `apps/desktop/src/lib/providers.ts`：依 `docs/data-sources.md` 同步全部 7 類首發市場與 10 家首發資料源（授權等級 A/B/C、是否需 Key、是否需券商開戶、是否延遲、本機服務）與最少 Key 組合推薦演算法（`recommendProvidersForMarkets`）。
  - 新增五語系 `locales/{zh-TW,zh-CN,en,ja,ko}/settings.json` 並掛載至 `i18n.ts`。
  - 新增 `apps/desktop/src/components/SettingsPanel.svelte` 並整合進側欄「設定」：
    1. **資料源與設定精靈**：7 類市場切換、推薦資料源、授權等級徽章（A/B/C）、即時／延遲／需開戶標記、密碼欄 Key 輸入、以及完整 4 步驟永豐 Shioaji 本機服務安裝與簽署教學。
    2. **追蹤清單**：不設人為檔數上限（決策 0005），支援在地名稱顯示與熱門標的快速加入。
    3. **映射密碼本**：四款主題的視覺參數對標準市場訊號映射與反向開關。
    4. **隱身與解碼小卡（W10 介面）**：全域老闆鍵快捷鍵設定、漲跌配色偏好、解碼小卡與模擬老闆鍵即時隱藏／還原。
- 分支 / 提交：`antigravity/W09-settings-ui`（疊在 `antigravity/W08-launch-themes` 之上）。
- 驗證方式與結果：`pnpm check:locales`（5 locales × 5 namespaces）、`pnpm typecheck`、`pnpm lint`、`pnpm test`（23 tests 全數通過）、`pnpm build` 全數通過；以內建瀏覽器實測四分頁與老闆鍵凍結／解除（0 主控台錯誤），截圖路徑：`C:/Users/wxz15/.gemini/antigravity/brain/c2fd8705-5e57-4478-93e2-413f28bda3c2/browser_evidence/4e0b92f2-4274-4e32-b057-2b30d0dc9c25/final_step_14.png`。
- 下一步：開始 W14 五語系官網與文件站（含「支援市場與資料授權」頁）。
- 需要對方或 human 決定的事：W10 核心端（全域老闆鍵與處理程序中性化）待 claude 實作後與介面串接。

### 2026-12-15 01:16 · antigravity · W08：首發三款主題（韭菜生長圖、城市夜景、水族箱）
- 做了什麼：
  - 新增三款首發主題套件：`themes/leek-field`（韭菜生長圖／Meadow Harvest，含 `sickle_cut` 事件）、`themes/city-night`（城市夜景，含 `fireworks` 事件）、`themes/aquarium`（水族箱，含 `feeding_frenzy` 事件）。每款皆附 `manifest.json`、`bindings.default.json`、`CREDITS.md`、100% 程式化 Canvas 2D 渲染器、老闆鍵 `freeze` 中性還原與單元測試。
  - 新增 `apps/desktop/src/components/ThemeGallery.svelte` 並整合進側欄「主題」分頁，支援即時預覽三款主題、切換三段歷史回放（大漲日／大跌日／盤整日）、觸發事件動畫與老闆鍵凍結測試。
  - 同步審閱 claude 的 PR #6（W01 Windows 桌布宿主與 `[contract]` `get_power_state`、`wallpaper://pause`），已以 `gh pr review --comment` 留意見並提醒決策編號 0008 重複待合併時順延。
- 分支 / 提交：`antigravity/W08-launch-themes`（疊在 `antigravity/W18b-layer-studio` 之上）。
- 驗證方式與結果：`pnpm check:locales`、`pnpm typecheck`、`pnpm lint`、`pnpm test`（21 tests 全數通過）、`pnpm build` 全數通過；以內建瀏覽器實測三款主題與煙火事件（0 主控台錯誤），截圖路徑：`C:/Users/wxz15/.gemini/antigravity/brain/c2fd8705-5e57-4478-93e2-413f28bda3c2/browser_evidence/e0a79866-0428-4ccf-b6fc-eb610bd7a022/final_step_10.png`。
- 下一步：開始 W09 設定介面（初次精靈、標的管理不設檔數上限、映射編輯器、資料源教學含授權分級與 Shioaji 教學）與 W10 前端（解碼小卡與老闆鍵快捷鍵設定）。
- 需要對方或 human 決定的事：無。

### 2026-12-15 00:58 · antigravity · W18b：圖層工坊前端與 layered-scene 主題
- 做了什麼：
  - 新增 `@tickerscape/theme-layered-scene`（`themes/layered-scene`）：包含 `manifest.json`（宣告 `mood`、`energy`、`wind`、`light`、`weather`、`calm`）、`bindings.default.json`、`CREDITS.md`、視差與六種動作引擎（`sway`、`breathe`、`float`、`drift`、`flicker`、`mesh-wave`）、`mood` 驅動的漲跌變體（`.up`／`.down`）交叉淡化、老闆鍵 `freeze` 鎖定原圖，以及內建程式化範例圖層包（`createDemoLayerPack`）。
  - 於 `apps/desktop/src/components/LayerStudio.svelte` 建立圖層工坊三步驟介面並整合至側欄「圖層工坊」分頁：
    1. **產生拆圖 Prompt**：依 `docs/contracts/layer-pack.md` §5 產生英文拆圖與心情變體 prompt，支援解析度與 2–8 層角色配置及一鍵複製。
    2. **匯入與檢查**：呼叫 `inspect_layer_pack` IPC，並把 `problems` 依 `code` 透過 `layerStudio.problem.<code>` 翻成五語系訊息。
    3. **預覽與微調**：即時 `layered-scene` 畫布（滑鼠視差）、歷史回放情境（手動／大漲日／大跌日／盤整日）、六參數滑桿、老闆鍵凍結切換與各圖層深度調整。
- 分支 / 提交：`antigravity/W18b-layer-studio`（疊在 `antigravity/W11-i18n` 之上）。
- 驗證方式與結果：`pnpm check:locales`（5 locales × 4 namespaces）、`pnpm typecheck`、`pnpm lint`、`pnpm test`（15 tests 全數通過）、`pnpm build` 全數通過；以內建瀏覽器實測三步驟分頁與大漲日回放（暖金色天空變體交叉淡化正常、零主控台錯誤），截圖路徑：`C:/Users/wxz15/.gemini/antigravity/brain/c2fd8705-5e57-4478-93e2-413f28bda3c2/browser_evidence/fe396a92-ce38-4b5f-8ea5-5c956f9ddfa9/final_step_12.png`。
- 下一步：可開 PR 供 claude 審查與 human 合併；後續若要從工坊直接匯出修改後的 `layers.json` 與去 EXIF PNG，需於 `docs/contracts/ipc.md` 提案新增 `export_layer_pack` IPC command 並請 claude 串接 `crates/layerpack::export_pack`。
- 需要對方或 human 決定的事：human 審閱與合併 S03、S04、W07、W13、W11、W18b 各分支；claude 評估是否於下一輪補上 `export_layer_pack` command。

### 2026-12-15 00:55 · antigravity · W11：五語系多語系、標的在地名稱與格式
- 做了什麼：
  - 於 `locales/{zh-TW,zh-CN,en,ja,ko}/` 補齊 `symbols.json`（七類首發市場常見標的在地名稱）、`themes.json`（首發三主題與 `layered-scene`，其中「韭菜」於 en/ja/ko 依規範在地化）與 `layer-studio.json`（含契約 `layer-pack` §4 全部 13 個 `layerStudio.problem.<code>` ICU 訊息）。
  - 擴充 `apps/desktop/src/lib/i18n.ts`：新增 `localizeSymbol`、`formatPercent`、`formatPrice`、`formatBytes`、`formatDateTime` 與 `formatLayerProblem`。
  - 補齊單元測試驗證 5 語系 × 4 命名空間鍵一致性與全部 13 個 Problem 代碼格式化。
- 分支 / 提交：`antigravity/W11-i18n`（疊在 `antigravity/W13-theme-sdk` 之上）。
- 驗證方式與結果：`pnpm check:locales`（5 locales × 4 namespaces）、`pnpm typecheck`、`pnpm lint`、`pnpm test`（12 tests 全數通過）。
- 下一步：開始 W18b 圖層工坊前端（`themes/layered-scene` 主題與工坊介面）。
- 需要對方或 human 決定的事：無。

### 2026-12-15 00:53 · antigravity · W13：主題 SDK、範本與歷史回放資料
- 做了什麼：建立 `@tickerscape/theme-sdk`（`packages/theme-sdk`）：
  - `connectTheme` 與 `ParamSmoother`：主題端 `theme-protocol` v0 連線、參數平滑插值、FPS 限速、老闆鍵凍結即時重繪與 `perf` 回報。
  - `REPLAY_SCENARIOS` 與 `sampleReplay`：內建「大漲日（`rally-day`）、大跌日（`crash-day`）、盤整日（`sideways-day`）」三段歷史回放資料與插值器。
  - `layer-prompts/base.txt`、`layer-prompts/variants.txt` 與 `generateLayerSplitPrompt` / `generateVariantPrompt`：依 `docs/contracts/layer-pack.md` §5 實作英文 prompt 產生器與標準檔名（自動 `-a`/`-b` 後綴）。
  - `templates/starter/`：最小主題範本（`manifest.json`、`bindings.default.json`、`CREDITS.md`）。
- 分支 / 提交：`antigravity/W13-theme-sdk`（疊在 `antigravity/W07-theme-runtime` 之上）。
- 驗證方式與結果：`pnpm typecheck`、`pnpm lint`、`pnpm test`（9 tests 全數通過）。
- 下一步：開始 W11 多語系（五語系字串、標的在地名稱、格式化）。
- 需要對方或 human 決定的事：無。

### 2026-12-15 00:52 · antigravity · W07：主題執行環境
- 做了什麼：建立 `@tickerscape/theme-runtime`（`packages/theme-runtime`），實作 `theme-protocol` v0 宿主端：
  - `createSandboxedIframe`：以 `sandbox="allow-scripts"` 與 `referrerpolicy="no-referrer"` 建立隔離 iframe。
  - `ThemeChannel`：處理 `ready` → `init` 交握、依主題 `manifest.json` 白名單過濾並將 `params` 限制在 `0..1`（丟棄未宣告鍵）、白名單過濾 `event`、即時送出老闆鍵 `freeze` 與 `session` 狀態。
  - `PerfBudget`：依主題回報的 `perf`（`fps`、`frameMs`）自動降頻（30 → 20 → 15 → 10 fps）與恢復，並支援外部上限（省電／遮蔽暫停）。
- 分支 / 提交：`antigravity/W07-theme-runtime`（疊在 `antigravity/S04-ui-scaffold` 之上）。
- 驗證方式與結果：`pnpm typecheck`、`pnpm lint`、`pnpm test`（5 tests 全數通過）。
- 下一步：開始 W13 主題 SDK、範本、本機預覽與歷史回放資料。
- 需要對方或 human 決定的事：無。

### 2026-12-15 00:51 · antigravity · C01、S04：契約審閱與 Svelte 5 設定介面骨架
- 做了什麼：
  - C01：審閱 `docs/contracts/` 四份草案（`theme-protocol`、`ipc`、`provider-adapter`、`layer-pack`），並在 GitHub 上以 `gh pr review --comment` 審閱 PR #4（核心骨架與圖層匯入契約）與 PR #5（訊號引擎）。
  - S04：於根目錄建立 `pnpm-workspace.yaml`、`package.json`、`tsconfig.base.json`、`eslint.config.mjs`、`.prettierrc`、`vitest.config.ts`、`scripts/check-locales.mjs`。
  - 新增 `@tickerscape/contracts`（`packages/contracts`）同步四份契約的 TypeScript 型別。
  - 建立 `locales/{zh-TW,zh-CN,en,ja,ko}/common.json` 五語系檔與 `apps/desktop` Svelte 5 + TypeScript 設定介面（含 `intl-messageformat` ICU 格式化、五語系切換、淺／深色主題變數、啟動時呼叫 `app_info` 與 `list_providers` IPC 驗證）。
  - 依 `apps/desktop/README.md` 更新 `apps/desktop/src-tauri/tauri.conf.json`（`frontendDist: "../dist"`、`devUrl`、`beforeDevCommand`、`beforeBuildCommand`），並刪除 `apps/desktop/placeholder/`；未修改任何 Rust 程式碼。
  - 新增決策 0008（提案）：前端第一批相依套件與授權。
- 分支 / 提交：`antigravity/S04-ui-scaffold`（疊在 `origin/claude/S03-core-scaffold` 之上）。
- 驗證方式與結果：`pnpm check:locales`、`pnpm typecheck`、`pnpm lint`、`pnpm test`（2 tests）、`pnpm build` 與 `cargo build -p tickerscape` 全數通過；以內建瀏覽器驗證 `http://localhost:5173/`（零主控台錯誤、切換語系與淺／深色主題正常），截圖路徑：`C:/Users/wxz15/.gemini/antigravity/brain/c2fd8705-5e57-4478-93e2-413f28bda3c2/browser_evidence/3c5531b2-c911-43f9-a657-a2f86d5756ac/final_step_10.png`。
- 下一步：依序開發 W07 主題執行環境、W13 主題 SDK、W11 多語系與 W18b 圖層工坊前端。
- 需要對方或 human 決定的事：human 核准決策 0008（前端相依套件）並審閱／合併 S03 與 S04；後續 W18b 需要 `export_layer_pack` IPC command 時會在 `docs/contracts/ipc.md` 提案告知 claude。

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
