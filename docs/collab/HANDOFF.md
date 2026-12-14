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

### 2026-12-14 · claude · S01、S02
- 做了什麼：在 Windows 開發機安裝 Rust（rustup，stable 1.100.1，MSVC 目標）與 pnpm 12.29.0；確認 MSVC Build Tools 2022 與 WebView2 已存在。建立 GitHub 私有庫並推送 main。
- 分支 / 提交：`claude/S01-S02-environment`（本筆紀錄與看板更新）。
- 驗證方式與結果：`rustc --version`、`cargo --version`、`pnpm --version` 皆正常；`origin/main` 已追蹤。
- 下一步：claude 開始 S03（Tauri 骨架）；antigravity 可開始 C01（契約審閱）。
- 需要對方或 human 決定的事：Mac 端尚未安裝 Rust 與 Xcode Command Line Tools（S01 未完成部分）。新開的終端機才會讀到 cargo 的 PATH，已開著的 Antigravity 需重開。私有庫在 GitHub 免費方案無法設定 main 分支保護，目前靠規則約束。

### 2026-12-14 · claude · 專案起步
- 做了什麼：建立共同開發架構：`AGENTS.md`（共用規則）、`CLAUDE.md`、`GEMINI.md`（各代理入口）、`docs/collab/`（任務看板、交接紀錄）、`docs/contracts/`（三份契約草案）、`docs/conventions/`（四份規範）、`docs/decisions/`（決策紀錄）、目錄骨架。
- 分支 / 提交：human 確認分工後，於 `main` 做第一次提交（初始提交為唯一例外，之後一律走分支）。
- 驗證方式與結果：未建置任何程式碼；本機缺 Rust 工具鏈與 pnpm。
- 下一步：human 完成 S01、S02；之後 claude 做 S03，antigravity 做 S04；雙方一起做 C01 契約審閱。
- 需要對方或 human 決定的事：目錄分工已由 human 確認。待 human 完成 S01（Rust、pnpm）與 S02（GitHub 遠端）。
