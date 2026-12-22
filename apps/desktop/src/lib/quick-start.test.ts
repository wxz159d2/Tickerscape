import { describe, expect, it } from "vitest";
import { PROVIDER_CATALOG } from "./providers.ts";
import { MARKET_PACKS } from "./quick-start.ts";

describe("quick start", () => {
  it("offers only markets that work without an account", () => {
    const free = PROVIDER_CATALOG.filter((p) => !p.needsKey && !p.needsBrokerageAccount);
    const markets = new Set(free.flatMap((p) => p.markets));
    const marketOf = { crypto: "crypto", metals: "precious_metal", twClose: "tw_stock" } as const;
    for (const pack of MARKET_PACKS) {
      expect(markets.has(marketOf[pack.id])).toBe(true);
      expect(pack.assets.length).toBeGreaterThan(0);
      for (const asset of pack.assets) expect(asset).toMatch(/^[A-Z]+:[A-Z0-9]+$/);
    }
  });
});
