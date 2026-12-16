import { describe, expect, it } from "vitest";
import {
  buildPaletteRegistry,
  buildWorkbenchRegistry,
  CommandRegistry
} from "@/lib/command-registry";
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

describe("workbench registry", () => {
  const registry = buildWorkbenchRegistry(false);
  const byId = (id: string) => registry.get(id);

  it("navigates to every Workbench workspace", () => {
    const hrefs = registry
      .list()
      .map((command) => command.href)
      .filter(Boolean);
    expect(hrefs.sort()).toEqual(
      [
        "/",
        "/inbox",
        "/planning",
        "/brainer",
        "/projects",
        "/notes",
        "/calendar",
        "/self",
        "/tasks",
        "/timeline",
        "/assignments",
        "/tags",
        "/settings"
      ].sort()
    );
  });

  it("names the Planning Desk by what it is", () => {
    expect(byId("go:/planning")?.label).toBe("Go to Planning Desk");
    expect(byId("go:/")?.label).toBe("Go to Today");
  });

  it("opens the global capture overlay instead of navigating", () => {
    const capture = byId("capture");
    expect(capture?.action).toBe("open-capture");
    expect(capture?.href).toBeUndefined();
  });

  it("keeps capture and the single-key toggle at the end", () => {
    expect(
      registry
        .list()
        .slice(-2)
        .map((c) => c.id)
    ).toEqual(["capture", "single-key"]);
  });

  it("shows single-key hints only when shortcuts are on", () => {
    expect(byId("capture")?.hint).toBeUndefined();
    const on = buildWorkbenchRegistry(true);
    expect(on.get("capture")?.hint).toBe("c");
    expect(on.get("go:/inbox")?.hint).toBe("i");
  });

  it("does not change the v4.0 palette", () => {
    expect(
      buildPaletteRegistry(false)
        .list()
        .some((command) => command.href === "/inbox")
    ).toBe(false);
    expect(buildPaletteRegistry(false).get("capture")?.href).toBe(
      "/tasks#quick-title"
    );
  });
});
