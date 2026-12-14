# Tickerscape

> See the market. Nobody else will.

Tickerscape turns live market data into ambient desktop art. Bring your own API keys, pick a theme, and your wallpaper quietly reflects stocks, indices, precious metals, commodities, FX, and crypto — readable to you, invisible to everyone else.

**Status:** pre-alpha, project setup. Not yet buildable.

## Repository layout

| Path | Contents |
| --- | --- |
| `apps/desktop/` | Tauri 2 desktop app (Rust core in `src-tauri/`, Svelte UI in `src/`) |
| `crates/` | Rust libraries: data hub, provider adapters, signals, bindings |
| `packages/theme-runtime/` | Theme sandbox and message channel |
| `packages/theme-sdk/` | SDK for theme authors |
| `themes/` | Built-in themes: leek-field, city-night, aquarium |
| `locales/` | UI strings: zh-TW, zh-CN, en, ja, ko |
| `website/` | Project website and docs site |
| `docs/` | Design, contracts, conventions, decisions, collaboration board |

## For contributors (humans and AI agents)

Read [AGENTS.md](AGENTS.md) first. Current work is tracked in [docs/collab/TASKS.md](docs/collab/TASKS.md); the full design is in [docs/design.md](docs/design.md).

## License

To be decided (Apache-2.0 or MPL-2.0). See `docs/decisions/`.
