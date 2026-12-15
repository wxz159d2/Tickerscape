import type { LicenseTier, Market } from "@tickerscape/contracts";

export interface ProviderCatalogEntry {
  id: string;
  name: string;
  markets: Market[];
  needsKey: boolean;
  needsBrokerageAccount: boolean;
  delayed: boolean;
  localService: boolean;
  connection: "WebSocket" | "REST" | "Stream" | "Local REST + SSE";
  tier: LicenseTier;
  termsUrl: string;
  verifiedOn: string;
}

export const ALL_MARKETS: readonly Market[] = [
  "crypto",
  "us_stock",
  "precious_metal",
  "fx",
  "crude_oil",
  "global_index",
  "tw_stock",
] as const;

/**
 * Launch provider catalog strictly synchronized with docs/data-sources.md (2026-12-15).
 */
export const PROVIDER_CATALOG: readonly ProviderCatalogEntry[] = [
  {
    id: "binance",
    name: "Binance Public",
    markets: ["crypto"],
    needsKey: false,
    needsBrokerageAccount: false,
    delayed: false,
    localService: false,
    connection: "WebSocket",
    tier: "B",
    termsUrl: "https://developers.binance.com/docs/binance-spot-api-docs",
    verifiedOn: "2026-12-15",
  },
  {
    id: "coinbase",
    name: "Coinbase Public",
    markets: ["crypto"],
    needsKey: false,
    needsBrokerageAccount: false,
    delayed: false,
    localService: false,
    connection: "WebSocket",
    tier: "B",
    termsUrl: "https://docs.cdp.coinbase.com/exchange/docs/welcome",
    verifiedOn: "2026-12-15",
  },
  {
    id: "coinmarketcap",
    name: "CoinMarketCap",
    markets: ["crypto"],
    needsKey: true,
    needsBrokerageAccount: false,
    delayed: false,
    localService: false,
    connection: "REST",
    tier: "A",
    termsUrl: "https://coinmarketcap.com/api/pricing/",
    verifiedOn: "2026-12-14",
  },
  {
    id: "finnhub",
    name: "Finnhub",
    markets: ["us_stock", "global_index"],
    needsKey: true,
    needsBrokerageAccount: false,
    delayed: false,
    localService: false,
    connection: "WebSocket",
    tier: "C",
    termsUrl: "https://finnhub.io/pricing",
    verifiedOn: "2026-12-14",
  },
  {
    id: "alpaca",
    name: "Alpaca",
    markets: ["us_stock"],
    needsKey: true,
    needsBrokerageAccount: false,
    delayed: false,
    localService: false,
    connection: "WebSocket",
    tier: "C",
    termsUrl: "https://alpaca.markets/data",
    verifiedOn: "2026-12-14",
  },
  {
    id: "gold-api",
    name: "gold-api.com",
    markets: ["precious_metal"],
    needsKey: false,
    needsBrokerageAccount: false,
    delayed: false,
    localService: false,
    connection: "REST",
    tier: "A",
    termsUrl: "https://www.gold-api.com/terms",
    verifiedOn: "2026-12-14",
  },
  {
    id: "oanda",
    name: "OANDA v20 (Demo)",
    markets: ["fx", "crude_oil", "global_index", "precious_metal"],
    needsKey: true,
    needsBrokerageAccount: false,
    delayed: false,
    localService: false,
    connection: "Stream",
    tier: "C",
    termsUrl: "https://developer.oanda.com/rest-live-v20/introduction/",
    verifiedOn: "2026-12-15",
  },
  {
    id: "shioaji",
    name: "SinoPac Shioaji (Local)",
    markets: ["tw_stock"],
    needsKey: false,
    needsBrokerageAccount: true,
    delayed: false,
    localService: true,
    connection: "Local REST + SSE",
    tier: "C",
    termsUrl: "https://sinotrade.github.io/",
    verifiedOn: "2026-12-15",
  },
  {
    id: "fugle",
    name: "Fugle",
    markets: ["tw_stock"],
    needsKey: true,
    needsBrokerageAccount: false,
    delayed: true,
    localService: false,
    connection: "WebSocket",
    tier: "C",
    termsUrl: "https://developer.fugle.tw/docs/data/intro",
    verifiedOn: "2026-12-14",
  },
  {
    id: "twse-openapi",
    name: "TWSE / TPEx OpenAPI",
    markets: ["tw_stock"],
    needsKey: false,
    needsBrokerageAccount: false,
    delayed: true,
    localService: false,
    connection: "REST",
    tier: "B",
    termsUrl: "https://openapi.twse.com.tw/",
    verifiedOn: "2026-12-15",
  },
];

/**
 * Recommends a minimal set of providers covering the selected markets,
 * preferring no-key/realtime sources first.
 */
export function recommendProvidersForMarkets(selected: readonly Market[]): ProviderCatalogEntry[] {
  const uncovered = new Set<Market>(selected);
  const chosen: ProviderCatalogEntry[] = [];

  const priorityOrder = ["binance", "gold-api", "finnhub", "oanda", "shioaji", "twse-openapi"];

  for (const id of priorityOrder) {
    if (uncovered.size === 0) break;
    const entry = PROVIDER_CATALOG.find((p) => p.id === id);
    if (!entry) continue;
    const covers = entry.markets.filter((m) => uncovered.has(m));
    if (covers.length === 0) continue;
    chosen.push(entry);
    for (const m of covers) {
      uncovered.delete(m);
    }
  }
  return chosen;
}
