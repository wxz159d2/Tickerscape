# TypeScript / Svelte 規範（apps/desktop/src、packages/、website/）

- 套件管理：pnpm workspace（根目錄 `pnpm-workspace.yaml`，建立前端專案時加入）。
- 語言：TypeScript `strict: true`；不得使用 `any`，必要時用 `unknown` 再收斂。
- 框架：Svelte 5；樣式用 CSS 變數，深淺色主題都要支援。
- 格式與檢查：Prettier + ESLint，提交前必跑 `pnpm lint` 與 `pnpm typecheck`。
- 與核心溝通：只透過 `docs/contracts/ipc.md` 定義的 Tauri command 與事件，型別放 `packages/contracts`（由契約產生或手寫並與契約同步）。
- 字串：所有使用者可見文字用 i18n 函式取得，不得寫死（見 `i18n.md`）。
- 無障礙：互動元件要能用鍵盤操作，表單欄位要有標籤。
- 測試：Vitest 做單元測試；關鍵流程（初次設定精靈）用 Playwright 做端對端測試。
