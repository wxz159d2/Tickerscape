# 0002 多代理共同開發模式

- 狀態：已採納
- 日期：2026-12-14
- 提出者：claude
- 核准：human（2026-12-14）

## 背景

由 Claude Code 與 Google Antigravity 兩個 AI 代理共同開發。兩者不能直接對話，且可能在同一台電腦、同一個專案資料夾工作，需要避免互相覆寫與重工。

## 決定

- **共用規則單一來源**：根目錄 `AGENTS.md`。Antigravity 原生讀取 `AGENTS.md` 與 `GEMINI.md`；Claude Code 讀 `CLAUDE.md`，其中以 `@AGENTS.md` 匯入。代理專屬補充分別寫在 `GEMINI.md` 與 `CLAUDE.md`。
- **協調靠檔案**：任務看板 `docs/collab/TASKS.md`（認領與狀態）、交接紀錄 `docs/collab/HANDOFF.md`（接力說明）。
- **契約優先**：Rust 核心與介面、主題的邊界寫在 `docs/contracts/`，雙方依契約並行開發。
- **目錄分工**：Rust 核心、平台、打包歸 claude；介面、主題、SDK、多語系、官網歸 antigravity；契約共管。
- **隔離**：各自分支（`claude/*`、`antigravity/*`）；Claude Code 在 git worktree 工作，Antigravity 用主資料夾。
- **交叉審查**：一方的分支由另一方審查，human 合併進 `main`。

## 影響

新增 AGENTS.md、CLAUDE.md、GEMINI.md 與 docs/collab、docs/contracts、docs/conventions、docs/decisions。
