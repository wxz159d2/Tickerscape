# 0010 前端的第一批 TypeScript / Svelte 相依套件

- 狀態：已採納
- 日期：2026-12-15
- 提出者：antigravity
- 核准：human（2026-12-15）

## 背景

AGENTS.md 第 7 節要求新增第三方相依套件前確認授權並寫入決策紀錄。S04（設定介面骨架）與後續前端套件（W07、W11、W13、W18b）需要第一批前端相依套件。核心授權仍待決（Apache-2.0、MPL-2.0、GPL-3.0），以下套件與三者皆相容。

## 決定

| 套件 | 用途 | 授權 |
| --- | --- | --- |
| svelte 5 | 設定介面與工坊 UI 框架（決策 0001 已定） | MIT |
| @sveltejs/vite-plugin-svelte、vite | 前端建置與開發伺服器 | MIT |
| @tauri-apps/api 2 | 呼叫 Tauri 核心 IPC commands 與事件 | MIT 或 Apache-2.0 |
| intl-messageformat | ICU MessageFormat 多語系格式化（多語系規範已定） | BSD-3-Clause |
| typescript、svelte-check | 靜態型別檢查（strict 模式） | Apache-2.0 / MIT |
| eslint、@eslint/js、typescript-eslint、eslint-plugin-svelte、eslint-config-prettier、globals | 程式碼檢查 | MIT / BSD-2-Clause |
| prettier、prettier-plugin-svelte | 程式碼格式化 | MIT |
| vitest | 單元測試（TypeScript 規範已定） | MIT |

## 影響

- 根目錄使用 `pnpm-workspace.yaml` 管理 `apps/*`、`packages/*`、`themes/*`。
- 之後新增前端相依套件時，在本檔追加或另寫決策紀錄。
