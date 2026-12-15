import { describe, expect, it } from "vitest";
import { trapTabTarget } from "@/lib/focus-trap";
import { LayerStack } from "@/lib/layer-stack";

describe("layer stack", () => {
  it("gives Escape to the topmost layer only", () => {
    const stack = new LayerStack();
    stack.push("palette");
    stack.push("capture");
    expect(stack.ownsEscape("capture")).toBe(true);
    expect(stack.ownsEscape("palette")).toBe(false);
  });

  it("hands Escape to the layer underneath once the top one closes", () => {
    const stack = new LayerStack();
    stack.push("inspector");
    const closeCapture = stack.push("capture");
    closeCapture();
    expect(stack.top()).toBe("inspector");
    expect(stack.ownsEscape("inspector")).toBe(true);
  });

  it("moves a re-pushed layer to the top without duplicating it", () => {
    const stack = new LayerStack();
    stack.push("a");
    stack.push("b");
    stack.push("a");
    expect(stack.top()).toBe("a");
    expect(stack.size).toBe(2);
  });

  it("owns nothing when empty and ignores removing an unknown layer", () => {
    const stack = new LayerStack();
    stack.remove("missing");
    expect(stack.top()).toBeUndefined();
    expect(stack.ownsEscape("palette")).toBe(false);
  });

  it("removes a layer from the middle without disturbing the order", () => {
    const stack = new LayerStack();
    stack.push("a");
    stack.push("b");
    stack.push("c");
    stack.remove("b");
    expect(stack.top()).toBe("c");
    expect(stack.has("b")).toBe(false);
    stack.remove("c");
    expect(stack.top()).toBe("a");
  });
});

describe("focus trap target", () => {
  it("wraps from the last control to the first and back", () => {
    expect(trapTabTarget(4, 3, false)).toBe(0);
    expect(trapTabTarget(4, 0, true)).toBe(3);
  });

  it("leaves ordinary moves to the browser", () => {
    expect(trapTabTarget(4, 1, false)).toBeNull();
    expect(trapTabTarget(4, 2, true)).toBeNull();
  });

  it("pulls stray focus back to an end of the layer", () => {
    expect(trapTabTarget(4, -1, false)).toBe(0);
    expect(trapTabTarget(4, -1, true)).toBe(3);
  });

  it("does nothing for a layer with no controls", () => {
    expect(trapTabTarget(0, -1, false)).toBeNull();
  });
});
