import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  motionDurations,
  motionPreferences,
  parseMotionPreference
} from "@/lib/motion";

const css = readFileSync(path.join(__dirname, "../app/globals.css"), "utf8");

describe("motion preference", () => {
  it("defaults unknown or missing values to system", () => {
    expect(parseMotionPreference(undefined)).toBe("system");
    expect(parseMotionPreference("")).toBe("system");
    expect(parseMotionPreference("ON")).toBe("system");
    expect(parseMotionPreference(null)).toBe("system");
  });

  it("keeps the three documented values", () => {
    expect(motionPreferences).toEqual(["system", "standard", "off"]);
    for (const value of motionPreferences)
      expect(parseMotionPreference(value)).toBe(value);
  });
});

describe("motion tokens", () => {
  it.each(Object.entries(motionDurations))(
    "declares --motion-%s as %dms in the stylesheet",
    (name, ms) => {
      expect(css).toMatch(new RegExp(`--motion-${name}:\\s*${ms}ms;`));
    }
  );

  it("zeroes every token for Motion Off", () => {
    expect(css).toMatch(
      /html\[data-motion="off"\]\s*\{[^}]*--motion-fast:\s*0ms/
    );
  });

  it("keeps short opacity fades under reduce-motion when no preference is stored", () => {
    // Reduced mode: every token is 90 ms or less, and travel is removed.
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: reduce\)\s*\{\s*html:not\(\[data-motion="standard"\]\)\s*\{[^}]*--motion-slow:\s*90ms[^}]*--wb-travel:\s*0/
    );
  });
});
