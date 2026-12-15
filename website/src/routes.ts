export type Page = "overview" | "markets" | "docs";

export type DocSection = "getting-started" | "providers" | "layer-studio" | "themes" | "faq";

export interface RouteState {
  page: Page;
  doc: DocSection;
}

export const DOC_SECTIONS: readonly { id: DocSection; labelKey: string }[] = [
  { id: "getting-started", labelKey: "site.docs.nav.gettingStarted" },
  { id: "providers", labelKey: "site.docs.nav.providers" },
  { id: "layer-studio", labelKey: "site.docs.nav.layerStudio" },
  { id: "themes", labelKey: "site.docs.nav.themes" },
  { id: "faq", labelKey: "site.docs.nav.faq" },
];

const DOC_SET = new Set<string>(DOC_SECTIONS.map((s) => s.id));

/**
 * Parses URL hash (`#/`, `#/markets`, `#/docs/providers`, etc.) into route state.
 */
export function parseHash(hash: string): RouteState {
  const clean = hash.replace(/^#\/?/, "").replace(/\/+$/, "");
  if (!clean) return { page: "overview", doc: "getting-started" };
  if (clean === "markets") return { page: "markets", doc: "getting-started" };
  if (clean === "docs") return { page: "docs", doc: "getting-started" };
  if (clean.startsWith("docs/")) {
    const sub = clean.slice("docs/".length);
    if (DOC_SET.has(sub)) {
      return { page: "docs", doc: sub as DocSection };
    }
    return { page: "docs", doc: "getting-started" };
  }
  return { page: "overview", doc: "getting-started" };
}

export function routeToHash(route: RouteState): string {
  if (route.page === "overview") return "#/";
  if (route.page === "markets") return "#/markets";
  return `#/docs/${route.doc}`;
}
