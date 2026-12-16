# Contributing to Tickerscape

Thank you for considering contributing to Tickerscape! Tickerscape is a free, open-source, personal-use live market wallpaper built with **Tauri 2 (Rust)**, **Svelte 5 / TypeScript**, and **WebGL2**.

> **Note:** Never commit API keys, credentials, `.env`, or `.env.local` files. Keep test credentials strictly in your local environment or OS keyring.

Contributions are accepted under the project's [Apache License 2.0](LICENSE).

## 1. Environment Setup

- **Node.js** 22+ and **pnpm** 10+
- **Rust** toolchain via `rustup` (toolchain pinned in `rust-toolchain.toml`)
- **Tauri 2 prerequisites**:
  - **Windows**: MSVC C++ Build Tools 2022 + WebView2
  - **macOS**: Xcode Command Line Tools

Install dependencies:

```bash
pnpm install
```

## 2. Verification Commands

Run these checks before opening a pull request:

```bash
# Frontend & localization
pnpm check:locales
pnpm typecheck
pnpm lint
pnpm test
pnpm build

# Rust workspace
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
```

When launching the desktop app for manual testing (see [README.md](README.md#building-from-source)), set `TICKERSCAPE_CONFIG_DIR` to a temporary directory so your test watchlist and keyring entries stay isolated from your personal configuration.

## 3. Commit & Pull Request Conventions

- Branch off `main`; never commit directly to `main`.
- Use **Conventional Commits** in English (`feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`), e.g.:
  ```text
  feat(aquarium): add buoyancy-driven fish schooling
  ```
- Code, identifiers, comments, and commit messages must be written in **English**.
- If your PR changes an interface contract in `docs/contracts/`, prefix the PR title with `[contract]` and update the contract before modifying code.
- Attach screenshots for any UI or theme change.

## 4. Adding a New Theme

1. Copy the starter template from `packages/theme-sdk/templates/starter/` into `themes/<your-theme-id>/`.
2. Declare your visual parameters (`0..1`) and events in `manifest.json` (Protocol 0) and default signal mappings in `bindings.default.json`.
3. Preview locally inside the exact production network-free sandbox (`sandbox="allow-scripts"`, `connect-src 'none'`):
   ```bash
   pnpm theme:preview themes/<your-theme-id>
   ```
4. **Sandbox & stealth rules**:
   - Themes receive only normalized `0..1` parameters and named events — never prices, tickers, or API keys.
   - Do not render ticker symbols, prices, or charts.
   - Support Boss Key `freeze`: immediately lock to a calm, neutral frame with no market cues.
   - Keep frame times well within the 30 fps budget and avoid memory leaks during long sessions.
5. See `packages/theme-sdk/README.md` and `docs/conventions/themes.md` for full details.

## 5. Adding a New Data Source

1. Check the provider's official terms of service first and verify compatibility with [docs/data-sources.md](docs/data-sources.md). Unofficial APIs, scrapers (e.g., unofficial Yahoo Finance), and APIs whose terms prohibit third-party apps are **not** accepted.
2. Implement the `ProviderAdapter` trait defined in [docs/contracts/provider-adapter.md](docs/contracts/provider-adapter.md) inside `crates/providers/`.
3. Record sanitized HTTP/WebSocket fixture files under `crates/providers/tests/fixtures/<provider>/` (zero real keys or personal account IDs) and write unit tests covering parsing, error handling, and rate limits.
4. For brokerage APIs that include order/account endpoints, enforce a hard-coded read-only allowlist so order/account endpoints can never be called.
5. Update `docs/data-sources.md` and the website provider table in `website/src/DocsSection.svelte`.

## 6. Translating UI & Symbols

Tickerscape maintains five interface locales: `zh-TW`, `zh-CN`, `en`, `ja`, and `ko` under `locales/<locale>/`.

- Never hardcode user-visible strings in components or scripts.
- Every JSON namespace (`common.json`, `settings.json`, `themes.json`, `layer-studio.json`, `symbols.json`, `website.json`, `preview.json`) must contain the exact same set of keys across all five locales.
- If you cannot translate a new key into all five languages yet, fill the English text temporarily and mark it with `TODO(i18n)`.
- For `symbols.json`, use official exchange or company names only; omit uncertain localized names so the UI falls back to the raw `EXCHANGE:SYMBOL` ID.
- Run `pnpm check:locales` to verify key parity and non-empty values across all locales.
