import { describe, expect, it } from "vitest";
import { buildPaletteRegistry, CommandRegistry } from "@/lib/command-registry";
import { paletteCommands } from "@/lib/shortcuts";

describe("command registry", () => {
  it("rejects duplicate ids instead of shadowing a command", () => {
    const registry = new CommandRegistry();
    registry.register({ id: "x", label: "X" });
    expect(() => registry.register({ id: "x", label: "Other" })).toThrow(
      /already registered/
    );
  });

  it("unregisters through the returned disposer", () => {
    const registry = new CommandRegistry();
    const dispose = registry.register({ id: "y", label: "Y" });
    dispose();
    expect(registry.get("y")).toBeUndefined();
  });

  it("keeps registration order", () => {
    const registry = new CommandRegistry();
    registry.register({ id: "b", label: "B" });
    registry.register({ id: "a", label: "A" });
    expect(registry.list().map((command) => command.id)).toEqual(["b", "a"]);
  });
});

describe("palette parity", () => {
  it.each([true, false])(
    "matches the palette commands exactly with single-key %s",
    (singleKeyOn) => {
      expect(buildPaletteRegistry(singleKeyOn).list()).toEqual(
        paletteCommands(singleKeyOn)
      );
    }
  );

  it("keeps the capture and single-key commands at the end", () => {
    const ids = paletteCommands(false).map((command) => command.id);
    expect(ids.slice(-2)).toEqual(["capture", "single-key"]);
  });
});
