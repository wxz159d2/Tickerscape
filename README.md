# Tickerscape

> See the market. Nobody else will.

Tickerscape turns live market data into ambient desktop art. Bring your own API keys, pick a theme, and your wallpaper quietly reflects stocks, indices, precious metals, commodities, FX, and crypto — readable to you, invisible to everyone else.

**Status:** pre-alpha, project setup. Not yet buildable.

## Supported markets and data licensing

Tickerscape does not provide market data. You sign up with a data provider yourself, and the app connects from your computer straight to that provider; nothing passes through our servers. Whether you may use a provider this way depends on **your** agreement with that provider, so we label each one:

- **A — Explicitly allowed:** the provider's terms explicitly allow use in third-party software.
- **B — Public data:** public, no-account market data from an exchange or official source.
- **C — Personal use:** the terms allow personal, non-commercial use and do not mention third-party software. Viewing your own data on your own computer reads as personal use, but we have not yet received written confirmation from the provider.

| Market | Free | Paid or with an account | Tier |
| --- | --- | --- | --- |
| Crypto | Real-time (Binance, Coinbase public feeds) | — | B |
| US stocks and ETFs | Real-time (Finnhub free key) | Full-market real-time (Massive, later) | C / A |
| Precious metals | Updated every 30 s (gold-api.com) | — | A |
| FX, oil, global index CFDs | Real-time (OANDA demo account) | — | C |
| Taiwan stocks | End-of-day (TWSE/TPEx OpenAPI) | Real-time (Fugle paid plan or partner broker) | B / C |
| Korea stocks | — | 15–20 min delayed (EODHD); real-time for KIS account holders | C |
| China A-shares, Europe | — | Delayed or real-time (EODHD) | C |
| Japan stocks | Not supported at launch; Nikkei 225 via CFD | — | C |
| Hong Kong stocks | Not supported at launch | — | — |

Unofficial or scraping APIs (such as unofficial Yahoo Finance endpoints) and APIs whose terms forbid third-party programs are never supported. This summary is not legal advice; read your provider's terms. Full details (in Traditional Chinese): [docs/data-sources.md](docs/data-sources.md).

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
