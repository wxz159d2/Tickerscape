import { describe, expect, it } from "vitest";
import { DOC_SECTIONS, parseHash, routeToHash } from "./routes.ts";

describe("website hash routes", () => {
  it("parses overview, markets, and all 5 doc sections directly", () => {
    expect(parseHash("")).toEqual({ page: "overview", doc: "getting-started" });
    expect(parseHash("#/")).toEqual({ page: "overview", doc: "getting-started" });
    expect(parseHash("#/markets")).toEqual({ page: "markets", doc: "getting-started" });
    expect(parseHash("#/docs")).toEqual({ page: "docs", doc: "getting-started" });

    for (const section of DOC_SECTIONS) {
      const hash = `#/docs/${section.id}`;
      const parsed = parseHash(hash);
      expect(parsed).toEqual({ page: "docs", doc: section.id });
      expect(routeToHash(parsed)).toBe(hash);
    }
  });
});
