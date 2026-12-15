import { describe, expect, it } from "vitest";
import { ALL_MARKETS, PROVIDER_CATALOG, recommendProvidersForMarkets } from "./providers.ts";

describe("provider catalog", () => {
  it("covers all 7 MVP markets and recommends minimal providers", () => {
    const rec = recommendProvidersForMarkets(ALL_MARKETS);
    const covered = new Set(rec.flatMap((p) => p.markets));
    for (const market of ALL_MARKETS) {
      expect(covered.has(market)).toBe(true);
    }
    expect(rec.length).toBeLessThanOrEqual(5);
  });

  it("matches docs/data-sources.md license tiers for key providers", () => {
    const byId = Object.fromEntries(PROVIDER_CATALOG.map((p) => [p.id, p]));
    expect(byId["gold-api"]?.tier).toBe("A");
    expect(byId["coinmarketcap"]?.tier).toBe("A");
    expect(byId["binance"]?.tier).toBe("B");
    expect(byId["shioaji"]?.needsBrokerageAccount).toBe(true);
    expect(byId["shioaji"]?.needsKey).toBe(false);
    expect(byId["shioaji"]?.localService).toBe(true);
    expect(byId["twse-openapi"]?.delayed).toBe(true);
  });
});
