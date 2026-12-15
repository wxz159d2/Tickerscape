# Tickerscape

> See the market. Nobody else will.

Tickerscape turns live market data into ambient desktop art. Bring your own API keys, pick a theme, and your wallpaper quietly reflects stocks, indices, precious metals, crude oil, FX, and crypto — readable to you, invisible to everyone else.

**Status:** pre-alpha, project setup. Not yet buildable.

## Free, open source, for personal use

Tickerscape is free and open source, made for personal use. There is no paid tier, subscription, in-app purchase or paid theme store.

## Supported markets and data licensing

Tickerscape does not provide market data. You sign up with a data provider yourself, and the app connects from your computer straight to that provider; nothing passes through our servers. Whether you may use a provider this way depends on **your** agreement with that provider, so we label each one:

- **A — Explicitly allowed:** the provider's terms explicitly allow use in third-party software.
- **B — Public data:** public, no-account market data from an exchange or official source.
- **C — Personal use:** the terms allow personal, non-commercial use and do not mention third-party software. A free, personal-use app showing your own data on your own computer reads as personal use, but we have not received written confirmation from the provider.

| Market | What you get | What you need | Tier |
| --- | --- | --- | --- |
| Crypto | Real-time prices; market sentiment index | Nothing (sentiment needs a free CoinMarketCap key) | B / A |
| US stocks and ETFs | Real-time | Free Finnhub key | C |
| Precious metals | Updated about every 30 s | Nothing | A |
| FX | Real-time | Free OANDA demo account | C |
| Crude oil | Real-time | Free OANDA demo account | C |
| Global indices | Real-time (CFD prices); US indices also via ETFs | Free OANDA demo account, or Finnhub | C |
| Taiwan stocks | Real-time | SinoPac brokerage account (Shioaji, free), or a Fugle account (real-time needs a paid plan or a partner broker) | C |
| Taiwan stocks, no account | End-of-day | Nothing (TWSE/TPEx OpenAPI) | B |

Japan, Korea, Hong Kong, China A-share and European individual stocks are not supported at launch. Unofficial or scraping APIs (such as unofficial Yahoo Finance endpoints) and APIs whose terms forbid third-party programs are never supported. For brokerage APIs that can place orders (Shioaji), Tickerscape only reads market data. This summary is not legal advice; read your provider's terms. Full details (in Traditional Chinese): [docs/data-sources.md](docs/data-sources.md).

## Repository layout

| Path | Contents |
| --- | --- |
| `apps/desktop/` | Tauri 2 desktop app (Rust core in `src-tauri/`, Svelte UI in `src/`) |
| `crates/` | Rust libraries: data hub, provider adapters, signals, bindings |
| `packages/theme-runtime/` | Theme sandbox and message channel |
| `packages/theme-sdk/` | SDK for theme authors |
| `themes/` | Built-in themes: leek-field, city-night, aquarium, ink-flow |
| `locales/` | UI strings: zh-TW, zh-CN, en, ja, ko |
| `website/` | Project website and docs site |
| `docs/` | Design, contracts, conventions, decisions, collaboration board |

## For contributors (humans and AI agents)

Read [AGENTS.md](AGENTS.md) first. Current work is tracked in [docs/collab/TASKS.md](docs/collab/TASKS.md); the full design is in [docs/design.md](docs/design.md).

## License

To be decided (Apache-2.0 or MPL-2.0). See `docs/decisions/`.
