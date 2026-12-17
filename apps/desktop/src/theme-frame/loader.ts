// Tiny classic-script loader for public/theme-frame.html.
// Loads ONLY the requested `?theme=<id>` bundle from `./themes/<id>.js`
// so unused themes and their embedded assets are never fetched or parsed.

export const BUILTIN_THEME_IDS = [
  "leek-field",
  "city-night",
  "aquarium",
  "ink-flow",
  "starry-lake",
  "glow-pond",
  "traveller",
  "dusk-field",
  "deep-reef",
  "layered-scene",
] as const;

const KNOWN = new Set<string>(BUILTIN_THEME_IDS);

const id = new URLSearchParams(location.search).get("theme") ?? "";
if (!KNOWN.has(id)) {
  console.error("theme-frame: unknown theme", id);
} else {
  const script = document.createElement("script");
  script.src = `./themes/${id}.js`;
  script.async = false;
  document.body.append(script);
}
