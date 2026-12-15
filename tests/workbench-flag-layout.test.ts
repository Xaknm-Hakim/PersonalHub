import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("protected layout flag gate", () => {
  const source = readFileSync("app/(protected)/layout.tsx", "utf8");

  it("authenticates before choosing a shell and gates on the flag", () => {
    expect(source).toContain("<AppShell>{children}</AppShell>");
    expect(source).toContain("<WorkbenchShell>{children}</WorkbenchShell>");
    expect(source).toContain("workbenchEnabled()");
    expect(source.indexOf("await requireOwnerSession()")).toBeLessThan(
      source.indexOf("workbenchEnabled()")
    );
  });
});
