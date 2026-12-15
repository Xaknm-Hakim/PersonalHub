import { describe, expect, it } from "vitest";
import { workbenchEnabled, workbenchFlagName } from "@/lib/workbench";

describe("Workbench feature flag", () => {
  it("is named consistently", () => {
    expect(workbenchFlagName).toBe("PERSONALHUB_WORKBENCH");
  });

  it("is off when unset", () => {
    expect(workbenchEnabled({})).toBe(false);
  });

  it("turns on only for the exact value true", () => {
    expect(workbenchEnabled({ PERSONALHUB_WORKBENCH: "true" })).toBe(true);
  });

  it.each(["", "false", "TRUE", "True", "1", "yes", " true", "true "])(
    "stays off for %j",
    (value) => {
      expect(workbenchEnabled({ PERSONALHUB_WORKBENCH: value })).toBe(false);
    }
  );
});
