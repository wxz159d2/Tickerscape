# crates

Rust libraries (owner: claude). Conventions: docs/conventions/rust.md.

| Crate | What | Contract |
| --- | --- | --- |
| `provider` (`tickerscape-provider`) | `ProviderAdapter` trait and shared types: `Market`, `LicenseInfo`, `Quote`, `AssetId` (`EXCHANGE:SYMBOL`), masked `Secret` | docs/contracts/provider-adapter.md |
| `layerpack` (`tickerscape-layerpack`) | Layer Studio: `layers.json` types, import checks, metadata-free export | docs/contracts/layer-pack.md |

Planned: data hub (W02), signal engine (W05), binding engine (W06), platform wallpaper hosts (W01).

```powershell
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
```
