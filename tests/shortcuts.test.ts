import { describe, expect, it } from "vitest";
import {
  filterCommands,
  findTasksCommand,
  isEditableTarget,
  isPaletteShortcut,
  paletteCommands,
  shouldRunSingleKey,
  singleKeyDestination,
  type KeyLike
} from "@/lib/shortcuts";

function key(overrides: Partial<KeyLike> & { key: string }): KeyLike {
  return {
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    isComposing: false,
    ...overrides
  };
}

describe("palette shortcut", () => {
  it("uses Cmd+K on macOS and Ctrl+K elsewhere", () => {
    expect(isPaletteShortcut(key({ key: "k", metaKey: true }), true)).toBe(
      true
    );
    expect(isPaletteShortcut(key({ key: "k", ctrlKey: true }), true)).toBe(
      false
    );
    expect(isPaletteShortcut(key({ key: "k", ctrlKey: true }), false)).toBe(
      true
    );
    expect(isPaletteShortcut(key({ key: "k", metaKey: true }), false)).toBe(
      false
    );
  });

  it("ignores plain K, extra modifiers and IME composition", () => {
    expect(isPaletteShortcut(key({ key: "k" }), false)).toBe(false);
    expect(
      isPaletteShortcut(key({ key: "k", ctrlKey: true, altKey: true }), false)
    ).toBe(false);
    expect(
      isPaletteShortcut(
        key({ key: "k", ctrlKey: true, isComposing: true }),
        false
      )
    ).toBe(false);
    expect(
      isPaletteShortcut(key({ key: "k", ctrlKey: true, keyCode: 229 }), false)
    ).toBe(false);
  });
});

describe("single-key shortcuts", () => {
  const input = { tagName: "INPUT", type: "text" };

  it("never fire when the preference is off", () => {
    expect(shouldRunSingleKey(key({ key: "c" }), null, false)).toBe(false);
  });

  it("never fire in editable fields, including selects and textareas", () => {
    expect(shouldRunSingleKey(key({ key: "c" }), input, true)).toBe(false);
    expect(
      shouldRunSingleKey(key({ key: "c" }), { tagName: "TEXTAREA" }, true)
    ).toBe(false);
    expect(
      shouldRunSingleKey(key({ key: "c" }), { tagName: "SELECT" }, true)
    ).toBe(false);
    expect(
      shouldRunSingleKey(
        key({ key: "c" }),
        { tagName: "DIV", isContentEditable: true },
        true
      )
    ).toBe(false);
  });

  it("fire on buttons, links and the page body", () => {
    expect(
      shouldRunSingleKey(
        key({ key: "c" }),
        { tagName: "INPUT", type: "checkbox" },
        true
      )
    ).toBe(true);
    expect(shouldRunSingleKey(key({ key: "c" }), { tagName: "A" }, true)).toBe(
      true
    );
    expect(
      shouldRunSingleKey(key({ key: "c" }), { tagName: "BODY" }, true)
    ).toBe(true);
  });

  it("never fire mid-composition, with modifiers, or on auto-repeat", () => {
    expect(
      shouldRunSingleKey(key({ key: "c", isComposing: true }), null, true)
    ).toBe(false);
    expect(
      shouldRunSingleKey(key({ key: "c", keyCode: 229 }), null, true)
    ).toBe(false);
    expect(
      shouldRunSingleKey(key({ key: "c", metaKey: true }), null, true)
    ).toBe(false);
    expect(
      shouldRunSingleKey(key({ key: "c", repeat: true }), null, true)
    ).toBe(false);
  });

  it("bind only non-destructive navigation", () => {
    expect(singleKeyDestination("c")).toBe("/tasks#quick-title");
    expect(singleKeyDestination("t")).toBe("/tasks");
    expect(singleKeyDestination("d")).toBe("/");
    expect(singleKeyDestination("x")).toBeUndefined();
    expect(singleKeyDestination("Delete")).toBeUndefined();
  });

  it("treats text inputs as editable and button-like inputs as not", () => {
    expect(isEditableTarget(input)).toBe(true);
    expect(isEditableTarget({ tagName: "INPUT", type: "submit" })).toBe(false);
    expect(isEditableTarget(null)).toBe(false);
  });
});

describe("command palette", () => {
  it("lists every module destination and capture, with hints only when shortcuts are on", () => {
    const off = paletteCommands(false);
    expect(
      off.filter((c) => c.href?.startsWith("/") && c.id.startsWith("go:"))
    ).toHaveLength(9);
    expect(off.find((c) => c.id === "capture")?.href).toBe(
      "/tasks#quick-title"
    );
    expect(off.every((c) => c.hint === undefined)).toBe(true);

    const on = paletteCommands(true);
    expect(on.find((c) => c.id === "capture")?.hint).toBe("c");
    expect(on.find((c) => c.id === "go:/tasks")?.hint).toBe("t");
  });

  it("offers the toggle with the label for its next state", () => {
    expect(
      paletteCommands(false).find((c) => c.action === "toggle-single-key")
        ?.label
    ).toBe("Turn single-key shortcuts on");
    expect(
      paletteCommands(true).find((c) => c.action === "toggle-single-key")?.label
    ).toBe("Turn single-key shortcuts off");
  });

  it("filters commands by label, case-insensitively", () => {
    const labels = filterCommands(paletteCommands(false), "  TASK ").map(
      (c) => c.label
    );
    expect(labels).toContain("Go to Tasks");
    expect(labels).toContain("Capture a task");
    expect(labels).not.toContain("Go to Notes");
  });

  it("offers task-only search through the existing ?q= filter", () => {
    expect(findTasksCommand("   ")).toBeUndefined();
    expect(findTasksCommand(" milk & eggs ")).toEqual({
      id: "find-tasks",
      label: 'Find tasks named "milk & eggs"',
      href: "/tasks?q=milk%20%26%20eggs"
    });
  });
});
