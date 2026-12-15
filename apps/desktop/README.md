# apps/desktop

Tauri 2 desktop app. Rust core in `src-tauri/` (owner: claude), Svelte 5 UI in `src/` (owner: antigravity).

- The Cargo workspace lives at the repo root (`apps/desktop/src-tauri` is a member).
- The pnpm workspace lives at the repo root (`apps/desktop` is `@tickerscape/desktop`).
- `src-tauri/tauri.conf.json` points `build.frontendDist` to `../dist`, `devUrl` to `http://localhost:5173`, `beforeDevCommand` to `pnpm --filter @tickerscape/desktop dev`, and `beforeBuildCommand` to `pnpm --filter @tickerscape/desktop build`.
- Commands available to the UI so far: `app_info`, `list_providers` (empty until W03), `inspect_layer_pack` (Layer Studio import checks). See `docs/contracts/ipc.md`.

Run the frontend in browser preview mode:

```powershell
pnpm dev
```

Build the frontend and run the Tauri desktop app:

```powershell
pnpm build
cargo run -p tickerscape
```
