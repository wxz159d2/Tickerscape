import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"];
const localesRoot = resolve(process.cwd(), "locales");

let hasError = false;

const namespacesByLocale = new Map();
for (const locale of LOCALES) {
  const dir = join(localesRoot, locale);
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort();
  namespacesByLocale.set(locale, files);
}

const referenceLocale = "en";
const refFiles = namespacesByLocale.get(referenceLocale) ?? [];

for (const locale of LOCALES) {
  const files = namespacesByLocale.get(locale) ?? [];
  for (const file of refFiles) {
    if (!files.includes(file)) {
      console.error(`[locales] Missing namespace ${locale}/${file}`);
      hasError = true;
    }
  }
  for (const file of files) {
    if (!refFiles.includes(file)) {
      console.error(`[locales] Extra namespace ${locale}/${file} (not in ${referenceLocale}/)`);
      hasError = true;
    }
  }
}

for (const file of refFiles) {
  const refObj = JSON.parse(readFileSync(join(localesRoot, referenceLocale, file), "utf8"));
  const refKeys = Object.keys(refObj)
    .filter((k) => k !== "_todo")
    .sort();

  for (const locale of LOCALES) {
    const targetPath = join(localesRoot, locale, file);
    const obj = JSON.parse(readFileSync(targetPath, "utf8"));
    const keys = Object.keys(obj)
      .filter((k) => k !== "_todo")
      .sort();

    for (const k of refKeys) {
      if (!(k in obj)) {
        console.error(`[locales] Missing key "${k}" in ${locale}/${file}`);
        hasError = true;
      } else if (typeof obj[k] !== "string" || obj[k].trim() === "") {
        console.error(`[locales] Empty or non-string value for "${k}" in ${locale}/${file}`);
        hasError = true;
      }
    }
    for (const k of keys) {
      if (!refKeys.includes(k)) {
        console.error(`[locales] Extra key "${k}" in ${locale}/${file}`);
        hasError = true;
      }
    }
  }
}

if (hasError) {
  process.exit(1);
}
console.log(`[locales] OK: ${LOCALES.length} locales × ${refFiles.length} namespaces verified.`);
