# AGENTS.md — Tickerscape 共同開發規則

本檔是所有 AI 代理（Claude Code、Google Antigravity）與人類開發者的**唯一共用規則來源**。
Antigravity 直接讀取本檔；Claude Code 透過 `CLAUDE.md` 匯入本檔。代理專屬的補充只寫在各自的入口檔，不得與本檔衝突。

## 1. 專案是什麼

Tickerscape（理財鑑賞家）是免費、開源、給個人使用的動態桌布：把使用者自備 API Key 取得的行情，轉成風景或抽象畫，讓人看桌面就能感知市場而旁人看不出。完整設計見 [docs/design.md](docs/design.md)。

已定案（變更須先寫決策紀錄，見第 6 節）：
- Windows 與 macOS 同步首發，各有安裝版與免安裝版；Linux 之後以社群為主。
- 介面語系：zh-TW、zh-CN、en、ja、ko。
- 免費開源、個人用途：沒有付費版、訂閱、內購或付費市集（決策 0005）。
- 首發市場：加密貨幣、美股、貴金屬、外匯、原油、全球指數、台股；資料源與授權以 [docs/data-sources.md](docs/data-sources.md) 為準。
- 首發主題：韭菜生長圖（leek-field）、城市夜景（city-night）、水族箱（aquarium）。
- 技術：Tauri 2（Rust 核心）+ Svelte/TypeScript 介面 + WebGL2 主題。

## 2. 參與者與分工

| 代號 | 參與者 | 角色 |
| --- | --- | --- |
| `human` | 專案負責人 | 定需求、做決策，並授權 `claude` 合併通過審查的 PR |
| `claude` | Claude Code | 審查 PR，通過後合併；human 指定時才開發 |
| `antigravity` | Google Antigravity | 所有開發與 PR，依[持續工作單](docs/collab/WORK-antigravity.md) |

目錄負責人（主要負責者先改，另一方要改須在任務看板登記）：

| 目錄 | 內容 | 主要負責 |
| --- | --- | --- |
| `apps/desktop/src-tauri/`、`crates/` | Rust 核心：桌布嵌入、資料中樞、轉接器、訊號、綁定、金鑰 | `antigravity` |
| `apps/desktop/src/` | Svelte 設定介面、精靈、系統匣選單 | `antigravity` |
| `packages/theme-runtime/` | 主題沙盒與訊息管道（前端側） | `antigravity` |
| `packages/theme-sdk/` | 主題 SDK、範本、本機預覽 | `antigravity` |
| `themes/` | 首發三款主題 | `antigravity` |
| `locales/` | 五語系字串 | `antigravity` |
| `website/` | 官網與文件站 | `antigravity` |
| 打包、簽章、CI（`.github/`） | 安裝版、免安裝版、公證、自動更新 | `antigravity`（`.github/workflows/` 須先經 human 同意） |
| `docs/contracts/` | 核心與介面、主題之間的介面契約 | **雙方共管** |
| `docs/decisions/` | 決策紀錄 | 任何人可提案，`human` 核准 |

> 分工已由 `human` 於 2026-12-16 調整：開發由 `antigravity` 負責，`claude` 約每 15 分鐘查看並審查一次，通過後直接合併，不必逐一確認。之後的調整也由 `human` 在此表修改。

## 3. 開工前必做（每次接手都要）

1. 讀 [docs/collab/TASKS.md](docs/collab/TASKS.md)，只做**指派給自己**或**未認領**的任務。
2. 讀 [docs/collab/HANDOFF.md](docs/collab/HANDOFF.md) 最新 3 筆，了解對方剛做了什麼。
3. 若任務涉及介面邊界，先讀 [docs/contracts/](docs/contracts/) 對應契約。
4. 認領任務：把看板上該任務的「負責」改成自己、「狀態」改為「進行中」、填上分支名。

## 4. 工作流程

- **分支**：`main` 受保護，任何代理都不直接提交到 `main`。
  - 分支名：`<代理>/<任務編號>-<簡述>`，例如 `claude/W02-data-hub`、`antigravity/W09-setup-wizard`。
- **同一資料夾的並行**：兩個代理不得同時在同一個工作目錄切換分支。
  - Claude Code 一律在 git worktree 中工作（`.claude/worktrees/` 或 `../Tickerscape-claude/`）。
  - Antigravity 使用主資料夾 `D:\Program\Tickerscape`。
- **提交訊息**：Conventional Commits（`feat:`、`fix:`、`docs:`、`refactor:`、`test:`、`chore:`），英文撰寫，結尾加上代理標記：
  ```
  feat(data-hub): add rate limiter for REST adapters

  Agent: claude
  Task: W02
  ```
- **合併**：開 PR（或在本機無遠端時由 `human` 審閱分支）→ `claude` 審查 → 結果為 `PASS` 且三項檢查都通過時，由 `claude` 合併。`antigravity` 不自行合併。下列事項仍須 `human` 決定，決定前不合併：新圖片的散布核准、授權與資料源條款、新的決策紀錄、`.github/workflows/`、付費項目。
- **交接**：每個 PR 的說明就是該項工作的交接紀錄。`HANDOFF.md`（新的在**最上方**，格式見該檔）與任務看板每天用一個收尾 PR 更新。

## 5. 介面契約優先

核心（Rust）與介面、主題之間的資料格式與訊息，以 `docs/contracts/` 為準：
- 先改契約、再改程式。契約變更須在 PR 標題加 `[contract]`，並由另一方代理確認。
- 契約內的型別名稱、欄位名稱、事件名稱一旦標為 `stable`，不得破壞式修改；需改動時新增版本。
- 主題永遠只拿到 0 到 1 的視覺參數與事件，**不得**接觸 API Key、標的代號、價格。

## 6. 決策紀錄

任何影響架構、授權、相依套件、資料源、平台的決定，寫一份 `docs/decisions/NNNN-標題.md`（格式見 [0000-template.md](docs/decisions/0000-template.md)），狀態從「提案」開始，`human` 核准後改為「已採納」。

## 7. 通用程式規範

- 程式碼、識別字、程式註解、提交訊息：**英文**（開源專案面向全球）。
- 給團隊看的文件（`docs/`）：繁體中文。
- 使用者可見的字串**一律**放 `locales/`，不得寫死在程式裡；新增字串時五個語系都要有鍵，未翻譯的先填英文並標 `TODO(i18n)`。
- 各語言細則：[docs/conventions/](docs/conventions/)（Rust、TypeScript/Svelte、主題、多語系）。動到哪種檔案就先讀哪份。製作主題的底圖、圖層與動態，一律依[動態圖製作流程](docs/conventions/living-pictures.md)。
- **極致快速、輕量是核心要求**，與功能正確同等重要；上限與量測方式見 [docs/conventions/performance.md](docs/conventions/performance.md)，超過上限的 PR 不合併。
- 不得提交任何 API Key、憑證、`.env`。測試用 Key 放在本機 `.env.local`（已被 `.gitignore` 排除）。
- 不得使用 Yahoo Finance 等非官方介面作為正式資料源。
- 新增第三方相依套件前，確認授權與核心授權 Apache-2.0 相容（決策 0015），並寫入決策紀錄。

## 8. 完成的定義

一個任務要標為「待審」，必須：
- 能在 Windows 與 macOS 建置（若該任務與平台相關，兩者都要實測或註明未測）。
- 有對應測試且通過；UI 任務附截圖到 PR 或交接紀錄。
- 新字串已加進五個語系。
- 更新了相關文件與契約。
- 影響繪製、常駐程式或程式大小的改動，在 PR 附上改動前後的數字（見 [效能規範](docs/conventions/performance.md)）。
- 在 PR 說明寫清楚做了什麼、測了什麼、沒測什麼。

## 9. 卡住時

不要猜測或擅自擴大範圍。在任務看板把狀態改為「卡住」，在 `HANDOFF.md` 寫清楚卡在哪、需要誰決定什麼，然後停下。
