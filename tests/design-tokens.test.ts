import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { securityHeaders } from "@/lib/security/headers";

const root = path.resolve(__dirname, "..");
const css = readFileSync(path.join(root, "app/globals.css"), "utf8");

function block(selector: string): Record<string, string> {
  const match = css.match(
    new RegExp(`${selector.replace(".", "\\.")}\\s*\\{([\\s\\S]*?)\\n\\}`)
  );
  if (!match) throw new Error(`missing block ${selector}`);
  const tokens: Record<string, string> = {};
  for (const [, name, value] of match[1].matchAll(/--([\w-]+):\s*([^;]+);/g))
    tokens[name] = value.trim();
  return tokens;
}

/** HSL triplet "h s% l%" to relative luminance per WCAG 2.x. */
function luminance(triplet: string): number {
  const [h, s, l] = triplet.split(/\s+/).map((part) => parseFloat(part));
  const sat = s / 100;
  const light = l / 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = sat * Math.min(light, 1 - light);
  const f = (n: number) =>
    light - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const [r, g, b] = [f(0), f(8), f(4)].map((v) =>
    v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const light = block(":root");
const dark = block(".dark");

describe("v4.0 semantic tokens", () => {
  it("defines every token in both themes", () => {
    for (const name of [
      "background",
      "foreground",
      "card",
      "muted",
      "muted-foreground",
      "primary",
      "primary-foreground",
      "ring",
      "border",
      "input",
      "control-border",
      "destructive",
      "destructive-foreground",
      "warning",
      "warning-foreground"
    ]) {
      expect(light[name], `light --${name}`).toBeTruthy();
      expect(dark[name], `dark --${name}`).toBeTruthy();
    }
  });

  const textPairs: Array<[string, string, number]> = [
    ["foreground", "background", 4.5],
    ["muted-foreground", "background", 4.5],
    ["muted-foreground", "muted", 4.5],
    ["primary", "background", 4.5],
    ["primary-foreground", "primary", 4.5],
    ["destructive-foreground", "destructive", 4.5],
    ["warning", "background", 4.5],
    ["foreground", "card", 4.5]
  ];

  for (const [theme, tokens] of [
    ["light", light],
    ["dark", dark]
  ] as const) {
    it(`meets WCAG AA text contrast in ${theme}`, () => {
      for (const [fg, bg, min] of textPairs) {
        expect(
          ratio(tokens[fg], tokens[bg]),
          `${theme} ${fg} on ${bg}`
        ).toBeGreaterThanOrEqual(min);
      }
    });

    it(`meets WCAG 1.4.11 control-border contrast (3:1) in ${theme}`, () => {
      expect(
        ratio(tokens["control-border"], tokens.background)
      ).toBeGreaterThanOrEqual(3);
      expect(
        ratio(tokens["control-border"], tokens.card)
      ).toBeGreaterThanOrEqual(3);
      expect(tokens.input).toBe(tokens["control-border"]);
    });

    it(`keeps the focus ring at 3:1 or better on the canvas in ${theme}`, () => {
      expect(ratio(tokens.ring, tokens.background)).toBeGreaterThanOrEqual(3);
    });
  }

  it("keeps the approved Forest and Stone primaries", () => {
    expect(light.primary).toBe("151 35% 31%");
    expect(light.background).toBe("84 17% 94%");
    expect(dark.background).toBe("154 15% 9%");
    expect(dark.primary).toBe("145 27% 63%");
  });
});

describe("self-hosted typography", () => {
  const fontDir = path.join(root, "app/fonts");
  it("ships only same-origin Latin woff2 files", () => {
    const files = readdirSync(fontDir)
      .filter((f) => f.endsWith(".woff2"))
      .sort();
    expect(files).toEqual([
      "ibm-plex-sans-latin-400-normal.woff2",
      "ibm-plex-sans-latin-500-normal.woff2",
      "ibm-plex-sans-latin-600-normal.woff2",
      "newsreader-latin-400-normal.woff2",
      "newsreader-latin-500-normal.woff2"
    ]);
  });

  it("ships the SIL OFL licence and copyright notices with the fonts", () => {
    for (const file of [
      "LICENSE-newsreader.txt",
      "LICENSE-ibm-plex-sans.txt"
    ]) {
      const text = readFileSync(path.join(fontDir, file), "utf8");
      expect(text).toMatch(/SIL Open Font License, Version 1\.1/);
      expect(text).toMatch(/Copyright \d{4}/);
    }
  });

  it("loads fonts through next/font, not a third-party stylesheet", () => {
    const faces = readFileSync(path.join(root, "app/font-faces.ts"), "utf8");
    expect(faces).toMatch(/next\/font\/local/);
    expect(faces).not.toMatch(/googleapis|gstatic|fonts\.google/);
    const layout = readFileSync(path.join(root, "app/layout.tsx"), "utf8");
    expect(layout).toMatch(/plexSans\.variable/);
    expect(layout).toMatch(/newsreader\.variable/);
  });

  it("keeps font-src self-only under the existing CSP", () => {
    const csp = securityHeaders("nonce", true)["Content-Security-Policy"];
    expect(csp).toContain("font-src 'self'");
    expect(csp).not.toMatch(/font-src[^;]*https?:/);
  });
});
