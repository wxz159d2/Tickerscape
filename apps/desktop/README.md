# apps/desktop

Tauri 2 desktop app. Rust core in `src-tauri/` (owner: claude), Svelte UI in `src/` (owner: antigravity).

- The Cargo workspace lives at the repo root; `src-tauri` is a member.
- Until the Svelte UI exists (S04), `tauri.conf.json` serves `placeholder/index.html`.
  S04 points `build.frontendDist` at the Svelte build output, adds `devUrl`,
  `beforeDevCommand` and `beforeBuildCommand`, and deletes `placeholder/`.
- Commands available to the UI so far: `app_info`, `list_providers` (empty until W03),
  `inspect_layer_pack` (Layer Studio import checks). See docs/contracts/ipc.md.

Run the core with the placeholder page:

```powershell
cargo run -p tickerscape
```
