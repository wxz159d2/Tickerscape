# Tickerscape

> See the market. Nobody else will.

Tickerscape turns live market data into ambient desktop art. Bring your own API keys, pick a living scene, and your wallpaper quietly reflects stocks, indices, precious metals, crude oil, FX, and crypto — readable to you, invisible to everyone else.

**Status:** Active open-source development (Windows & macOS). Pre-built installers are not yet released; you can build and run from source today.

## Highlights & Features

- **Discreet Ambient Scenery:** Market moves become sunlight, mist, clouds, ripples, fireflies, shooting stars, and wildlife — never charts, numbers, arrows, or red/green tickers.
- **10 Built-in Living Themes + Layer Studio:** Nine GPU-accelerated WebGL2 themes using physical 3D cameras, depth-of-field, bloom, real-time reflections, and shared causal wind/water simulation, plus a multi-layer parallax **Layer Studio** for your own transparent PNG art. Each theme is bundled separately so only the active theme is loaded.
- **Personal Binding Cipher:** Remap market signals (`watchlist.change`, `watchlist.volatility`, `watchlist.breadth`, `watchlist.downside`, or individual symbols) to any theme's visual parameters with instant live preview and one-click reset.
- **7 Markets & 10 Official Data Sources:** Direct machine-to-provider connections for Crypto, US Stocks & ETFs, Taiwan Stocks & Indices, Precious Metals, FX, Crude Oil, and Global Indices — with automatic failover, live health status, and exchange trading calendars (official holidays & DST).
- **System Tray & Global Freeze Shortcut:** Runs quietly in the system tray (single-instance) with a customizable global shortcut (default `Ctrl+Alt+Shift+F9`) that snaps all wallpapers and the private Decode Card to a neutral still frame within 100 ms. Default tray and shortcut labels stay completely neutral.
- **Power & GPU Aware:** Automatically pauses rendering when a fullscreen app is active, slows to 10 fps on battery saver, and adapts across three quality tiers (`high` / `medium` / `low`) to stay light on integrated GPUs.
- **Private, Sandboxed & Free Forever:** Free, open source (Apache-2.0), personal use only — no paid tier, subscription, telemetry, or relay server. API keys are stored encrypted in the OS keyring and never reach the UI or themes. Themes run inside a strict network-free iframe sandbox (`sandbox="allow-scripts"`, `connect-src 'none'`) receiving only normalized `0..1` parameters and event names.
- **5 Languages & Accessible UI:** Full interface in **English**, **繁體中文**, **简体中文**, **日本語**, and **한국어** with regional market-color conventions, keyboard navigation, and WCAG AA contrast.

---

## Built-in Themes (10)

### Live Theme Previews

| Meadow Harvest (`leek-field`) | Deep Reef Aquarium (`aquarium`) | City Night (`city-night`) |
| :---: | :---: | :---: |
| ![Meadow Harvest](docs/screenshots/leek-field.webp) | ![Deep Reef Aquarium](docs/screenshots/aquarium.webp) | ![City Night](docs/screenshots/city-night.webp) |

| Starry Lake (`starry-lake`) | Firefly Pond (`glow-pond`) | Traveller (`traveller`) |
| :---: | :---: | :---: |
| ![Starry Lake](docs/screenshots/starry-lake.webp) | ![Firefly Pond](docs/screenshots/glow-pond.webp) | ![Traveller](docs/screenshots/traveller.webp) |

| Dusk Field (`dusk-field`) | Deep Reef (`deep-reef`) | Flowing Light (`ink-flow`) |
| :---: | :---: | :---: |
| ![Dusk Field](docs/screenshots/dusk-field.webp) | ![Deep Reef](docs/screenshots/deep-reef.webp) | ![Flowing Light](docs/screenshots/ink-flow.webp) |

| Layered Scene (`layered-scene` — Layer Studio demo) |
| :---: |
| ![Layered Scene](docs/screenshots/layered-scene.webp) |

*Captured directly from the live WebGL2 / canvas themes. Several backdrop plates are AI-generated and documented in each theme's `CREDITS.md`.*

### Theme Directory

| Theme | ID | Rendering | Visual cues & events |
| --- | --- | --- | --- |
| **Meadow Harvest** | `leek-field` | Integrated 3D WebGL2 + DoF/bloom | 3D garlic-chive rows grounded in furrowed soil, sunlit pollen, rain sheen, and directional `sickle_cut` harvest sweep |
| **Deep Reef Aquarium** | `aquarium` | Integrated 3D WebGL2 + 3D Boids | Metre-scale 3-species fish schools with coral-branch depth occlusion, caustics, light shafts, and `feeding_frenzy` |
| **City Night** | `city-night` | WebGL2 rainy window + bokeh | Warm amber skyline & brisk traffic vs. cool indigo mist & running window raindrops; `fireworks` event |
| **Starry Lake** | `starry-lake` | 2-pass WebGL2 live mirror | Real-time rippled lake reflections of twinkling stars, flowing Milky Way, aurora, lantern flicker, bobbing rowboat, and `meteor_shower` |
| **Firefly Pond** | `glow-pond` | WebGL2 living scene | Breathing fox watching flocking fireflies that dynamically light the pond, willow sway, water ripples, and `lily_bloom` |
| **Traveller** | `traveller` | WebGL2 watercolour scene | Wind-driven cloak & hair, flowing sea of clouds, flickering lantern light, drifting petals, fixed paper grain, and `petal_gust` |
| **Dusk Field** | `dusk-field` | WebGL2 sky & weather | Volumetric clouds, drifting shadows, valley mist, wind-swept grass waves, distant rain, and `bird_flock` |
| **Deep Reef** | `deep-reef` | WebGL2 volumetric reef | Animated translucent jellyfish with trailing tentacles, swaying sea-fans, caustic floor patterns, bubbles, and `jelly_glow` |
| **Flowing Light** | `ink-flow` | WebGL2 fluid simulation | Luminous ink currents shifting warmth, speed, and density with `bloom` event |
| **Layered Scene** | `layered-scene` | Multi-layer parallax canvas | Import your own transparent PNG layers in Layer Studio with motion, mood cross-fades, and live apply |

> Preview any theme locally in the real sandbox with `pnpm theme:preview themes/<id>`.

---

## Supported Markets & Data Licensing

Tickerscape does not provide market data. You sign up with a data provider yourself, and the app connects from your computer straight to that provider; nothing passes through our servers. Whether you may use a provider this way depends on **your** agreement with that provider, so we label each one:

- **A — Explicitly allowed:** the provider's terms explicitly allow use in third-party software.
- **B — Public data:** public, no-account market data from an exchange or official source.
- **C — Personal use:** the terms allow personal, non-commercial use and do not mention third-party software. A free, personal-use app showing your own data on your own computer reads as personal use, but we have not received written confirmation from the provider.

### Data Source Adapter Status

| Provider | Markets | Status | What you need | Latency | Tier |
| --- | --- | --- | --- | --- | --- |
| **Binance** | Crypto | **Implemented** | No account needed | Real-time (WS) | B |
| **Coinbase** | Crypto (backup) | **Implemented** | No account needed | Real-time (WS) | B |
| **CoinMarketCap** | Crypto sentiment (Fear & Greed) | **Implemented** | Free API key | 15m poll (REST) | A |
| **gold-api.com** | Precious metals | **Implemented** | No account needed | ~30s cache (REST) | A |
| **Finnhub** | US stocks & ETFs | **Implemented** | Free API key | Real-time (WS) | C |
| **Alpaca** | US stocks & ETFs (backup) | **Implemented** | Free account (IEX feed) | Real-time (WS) | C |
| **OANDA v20** | FX, crude oil, global indices, metals | **Implemented** | Free practice/live account (pricing stream only) | Real-time (stream) | C |
| **SinoPac Shioaji** | Taiwan stocks & indices | **Implemented** | SinoPac brokerage account + market-data-only key & secret (managed local service built in) | Real-time (SSE) | C |
| **Fugle MarketData** | Taiwan stocks | **Implemented** | Fugle API key | Real-time (WS) | C |
| **TWSE / TPEx OpenAPI** | Taiwan stocks (no account / backup) | **Implemented** | No account needed | End-of-day (REST) | B |
| MetalCharts | Precious metals (backup) | Planned | Free API key | ~30s (REST) | A |

Japan, Korea, Hong Kong, China A-share, and European individual stocks are not supported at launch. Unofficial or scraping APIs (such as unofficial Yahoo Finance endpoints) and APIs whose terms forbid third-party programs are never supported. For brokerage APIs (Shioaji, Alpaca, OANDA), Tickerscape enforces a strict read-only market-data allowlist and never calls order, account, or position endpoints. This summary is not legal advice; read your provider's terms. Full details (in Traditional Chinese): [docs/data-sources.md](docs/data-sources.md).

---

## Building from Source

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
pnpm theme:preview themes/starry-lake

# Build and launch the desktop app
pnpm build
cargo run -p tickerscape --release --features tauri/custom-protocol
```

## Repository Layout

| Path | Contents |
| --- | --- |
| `apps/desktop/` | Tauri 2 desktop app (Rust core in `src-tauri/`, Svelte 5 UI in `src/`) |
| `crates/` | Rust libraries: data hub, exchange calendar, provider adapters, signals, bindings, layer pack, wallpaper |
| `packages/contracts/` | Shared TypeScript IPC & theme protocol types |
| `packages/theme-runtime/` | Theme sandbox iframe and message channel |
| `packages/theme-sdk/` | Theme SDK, shared WebGL2 camera/DoF/bloom/wind/water/fog helpers, starter template, local preview CLI |
| `themes/` | 10 built-in themes (`leek-field`, `aquarium`, `city-night`, `starry-lake`, `glow-pond`, `traveller`, `dusk-field`, `deep-reef`, `ink-flow`, `layered-scene`) |
| `locales/` | Five-locale catalogs: `zh-TW`, `zh-CN`, `en`, `ja`, `ko` |
| `website/` | Project website and documentation site |
| `docs/` | Design, contracts, conventions, decisions, screenshots, collaboration board |

## Contributing & Security

- Please read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request (AI agents should also read [AGENTS.md](AGENTS.md)).
- To report a security issue privately, see [SECURITY.md](SECURITY.md). Never post API keys or brokerage credentials in issues or PRs.

## License

[Apache License 2.0](LICENSE). Some pictures are AI-generated; the `CREDITS.md` next to them names the tool and its terms.
