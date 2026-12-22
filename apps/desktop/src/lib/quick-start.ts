import type { SceneMood } from "@tickerscape/contracts";

export const MOODS: readonly SceneMood[] = ["wander", "serene", "sunny", "lively", "misty"];

export interface MarketPack {
  id: "crypto" | "metals" | "twClose";
  assets: readonly string[];
}

/** Ready-made watchlists that work at once: no account, no API key. */
export const MARKET_PACKS: readonly MarketPack[] = [
  { id: "crypto", assets: ["BINANCE:BTCUSDT", "BINANCE:ETHUSDT", "BINANCE:SOLUSDT"] },
  { id: "metals", assets: ["SPOT:XAUUSD", "SPOT:XAGUSD"] },
  { id: "twClose", assets: ["TWSE:0050", "TWSE:2330", "TWSE:2317"] },
];
