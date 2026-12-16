# Tickerscape

> See the market. Nobody else will.

Tickerscape turns live market data into ambient desktop art. Bring your own API keys, pick a theme, and your wallpaper quietly reflects stocks, indices, precious metals, crude oil, FX, and crypto — readable to you, invisible to everyone else.

**Status:** Active open-source development (Windows & macOS). Pre-built installers are not yet released; you can build and run from source today.

## Free, open source, for personal use

Tickerscape is free and open source, made for personal use. There is no paid tier, subscription, in-app purchase, or paid theme store. Themes run inside a strict network-free iframe sandbox (`sandbox="allow-scripts"`, `connect-src 'none'`) receiving only normalized `0..1` visual parameters — never prices, ticker symbols, or API keys.

## Built-in themes (5)

| Theme | ID | Rendering | Visual cues |
| --- | --- | --- | --- |
| **City Night** (Rainy Window) | `city-night` | WebGL2 + backdrop plate | Warm amber glow & brisk traffic vs. cool indigo haze & heavier rain |
| **Meadow Harvest** (Leek Field) | `leek-field` | WebGL2 + instanced blades | Lush sunlit swaying meadow & sunset bloom vs. overcast storm & wind-bent grass |
| **Deep Reef Aquarium** | `aquarium` | WebGL2 + 2.5D Boids school | Bright turquoise water, god rays & high schooling fish vs. deep dark blue & low reef rest |
| **Flowing Light** (Ink Flow) | `ink-flow` | WebGL2 fluid simulation | Warm, lively currents vs. cool, quiet ripples |
| **Layered Scene** (Layer Studio) | `layered-scene` | Multi-layer parallax canvas | User-imported transparent PNG layers with motion & mood cross-fading |

> Preview any theme locally in the real sandbox with `pnpm theme:preview themes/<id>`.

### Screenshots

| City Night | Meadow Harvest | Deep Reef Aquarium |
| :---: | :---: | :---: |
| ![City Night](docs/screenshots/city-night.webp) | ![Meadow Harvest](docs/screenshots/leek-field.webp) | ![Deep Reef Aquarium](docs/screenshots/aquarium.webp) |

| Flowing Light | Layered Scene (built-in demo layers) |
| :---: | :---: |
| ![Flowing Light](docs/screenshots/ink-flow.webp) | ![Layered Scene](docs/screenshots/layered-scene.webp) |

Captured from the running themes. The backdrops of the first three are AI-generated; see `CREDITS.md` in each theme folder.

## Supported markets and data licensing

Tickerscape does not provide market data. You sign up with a data provider yourself, and the app connects from your computer straight to that provider; nothing passes through our servers. Whether you may use a provider this way depends on **your** agreement with that provider, so we label each one:

- **A — Explicitly allowed:** the provider's terms explicitly allow use in third-party software.
- **B — Public data:** public, no-account market data from an exchange or official source.
- **C — Personal use:** the terms allow personal, non-commercial use and do not mention third-party software. A free, personal-use app showing your own data on your own computer reads as personal use, but we have not received written confirmation from the provider.

### Data source adapter status

| Provider | Markets | Status | What you need | Latency | Tier |
| --- | --- | --- | --- | --- | --- |
| **Binance** | Crypto | **Implemented** | No account needed | Real-time (WS) | B |
| **gold-api.com** | Precious metals | **Implemented** | No account needed | ~30s cache (REST) | A |
| **Finnhub** | US stocks & ETFs | **Implemented** | Free API key | Real-time (WS) | C |
| **SinoPac Shioaji** | Taiwan stocks & indices | **Implemented** | SinoPac brokerage account and a market-data-only key. Tickerscape can download and run SinoPac's local Shioaji service (settings screen in progress), or use one you run yourself | Real-time (SSE) | C |
| Coinbase | Crypto (backup) | Planned | No account needed | Real-time (WS) | B |
| CoinMarketCap | Crypto sentiment | Planned | Free API key | ~15s (REST) | A |
| Alpaca | US stocks (backup) | Planned | Free account | Real-time (WS) | C |
| MetalCharts | Precious metals (backup) | Planned | Free API key | ~30s (REST) | A |
| OANDA v20 | FX, crude oil, global indices, metals | Planned | Free demo account | Real-time (stream) | C |
| Fugle | Taiwan stocks | Planned | Fugle account (paid / partner broker for real-time) | Real-time (WS) | C |
| TWSE / TPEx OpenAPI | Taiwan stocks (no account) | Planned | No account needed | End-of-day | B |

Japan, Korea, Hong Kong, China A-share, and European individual stocks are not supported at launch. Unofficial or scraping APIs (such as unofficial Yahoo Finance endpoints) and APIs whose terms forbid third-party programs are never supported. For brokerage APIs that can place orders (Shioaji), Tickerscape enforces a read-only allowlist and never calls order or account endpoints. This summary is not legal advice; read your provider's terms. Full details (in Traditional Chinese): [docs/data-sources.md](docs/data-sources.md).

## Building from source

### Prerequisites

- **Node.js** 22+ and **pnpm** 10+
- **Rust** toolchain (`rustup`, version pinned in `rust-toolchain.toml`)
- **Platform dependencies** for Tauri 2:
  - **Windows**: Visual Studio C++ Build Tools & WebView2 Runtime
  - **macOS**: Xcode Command Line Tools

### Commands

```bash
# Install workspace dependencies
pnpm install

# Verify locales, types, lint, unit tests, and frontend/website builds
pnpm check:locales
pnpm typecheck
pnpm lint
pnpm test
pnpm build

# Verify Rust core
cargo test --workspace

# Run a single theme in the local sandboxed previewer
pnpm theme:preview themes/city-night

# Build and launch the desktop app
pnpm build
cargo run -p tickerscape --release --features tauri/custom-protocol
```

## Repository layout

| Path | Contents |
| --- | --- |
| `apps/desktop/` | Tauri 2 desktop app (Rust core in `src-tauri/`, Svelte 5 UI in `src/`) |
| `crates/` | Rust libraries: data hub, provider adapters, signals, bindings |
| `packages/contracts/` | Shared TypeScript IPC & theme protocol types |
| `packages/theme-runtime/` | Theme sandbox iframe and message channel |
| `packages/theme-sdk/` | Theme SDK, WebGL2 helpers, starter template, local sandbox preview CLI |
| `themes/` | Built-in themes: `leek-field`, `city-night`, `aquarium`, `ink-flow`, `layered-scene` |
| `locales/` | Five-locale catalogs: `zh-TW`, `zh-CN`, `en`, `ja`, `ko` |
| `website/` | Project website and documentation site |
| `docs/` | Design, contracts, conventions, decisions, collaboration board |

## Contributing & Security

- Please read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request (AI agents should also read [AGENTS.md](AGENTS.md)).
- To report a security issue privately, see [SECURITY.md](SECURITY.md). Never post API keys or brokerage credentials in issues or PRs.

## License

[Apache License 2.0](LICENSE). Some pictures are AI-generated; the `CREDITS.md` next to them names the tool and its terms.
