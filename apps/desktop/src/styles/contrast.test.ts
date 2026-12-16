import { describe, expect, it } from "vitest";

function relativeLuminance(hex: string): number {
  const r = Number.parseInt(hex.slice(1, 3), 16) / 255;
  const g = Number.parseInt(hex.slice(3, 5), 16) / 255;
  const b = Number.parseInt(hex.slice(5, 7), 16) / 255;
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastRatio(hexA: string, hexB: string): number {
  const [l1, l2] = [relativeLuminance(hexA), relativeLuminance(hexB)].sort((a, b) => b - a);
  return (l1! + 0.05) / (l2! + 0.05);
}

/** Synchronized with apps/desktop/src/styles/tokens.css (:root and [data-theme="dark"]). */
const PALETTES = {
  light: {
    backgrounds: {
      canvas: "#f5f7f6",
      surface: "#ffffff",
      elevated: "#eef2f0",
    },
    foregrounds: {
      textPrimary: "#14211c",
      textSecondary: "#41544c",
      textMuted: "#4e625a",
      accent: "#1d7a5c",
      statusOk: "#146c47",
      statusWarn: "#8a5609",
      statusErr: "#b82626",
    },
    accentFg: "#ffffff",
  },
  dark: {
    backgrounds: {
      canvas: "#0f1614",
      surface: "#16201d",
      elevated: "#1e2b27",
    },
    foregrounds: {
      textPrimary: "#edf4f1",
      textSecondary: "#a7bbb2",
      textMuted: "#8ea59c",
      accent: "#38b288",
      statusOk: "#48bb78",
      statusWarn: "#ecc94b",
      statusErr: "#fc8181",
    },
    accentFg: "#0b1612",
  },
} as const;

describe("tokens.css WCAG 2.1 AA contrast", () => {
  for (const [mode, palette] of Object.entries(PALETTES)) {
    it(`meets >= 4.5:1 AA contrast for all foreground tokens in ${mode} mode`, () => {
      for (const [fgName, fgHex] of Object.entries(palette.foregrounds)) {
        for (const [bgName, bgHex] of Object.entries(palette.backgrounds)) {
          const ratio = contrastRatio(fgHex, bgHex);
          expect(ratio, `${mode} ${fgName} (${fgHex}) on ${bgName} (${bgHex})`).toBeGreaterThanOrEqual(
            4.5,
          );
        }
      }
      const btnRatio = contrastRatio(palette.accentFg, palette.foregrounds.accent);
      expect(btnRatio, `${mode} accent button fg/bg`).toBeGreaterThanOrEqual(4.5);
    });
  }
});
