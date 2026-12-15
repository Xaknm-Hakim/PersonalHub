import { describe, expect, it } from "vitest";
import {
  inspectorSelection,
  safeWorkspaceReturn,
  workspaceHref
} from "@/lib/workbench-inspector";

describe("inspectorSelection", () => {
  it("reads an edit id, a create request, or nothing", () => {
    expect(inspectorSelection({ edit: "abc" })).toEqual({
      mode: "edit",
      id: "abc"
    });
    expect(inspectorSelection({ new: "1" })).toEqual({ mode: "create" });
    expect(inspectorSelection({ q: "x" })).toEqual({ mode: "closed" });
  });
  it("lets edit win over new and ignores blank or unknown values", () => {
    expect(inspectorSelection({ edit: "abc", new: "1" })).toEqual({
      mode: "edit",
      id: "abc"
    });
    expect(inspectorSelection({ edit: "  " })).toEqual({ mode: "closed" });
    expect(inspectorSelection({ new: "yes" })).toEqual({ mode: "closed" });
    expect(inspectorSelection(new URLSearchParams("edit=z"))).toEqual({
      mode: "edit",
      id: "z"
    });
  });
});

describe("workspaceHref", () => {
  it("keeps list filters when selecting, creating and closing", () => {
    const params = { q: "lab", status: "todo", edit: "old" };
    expect(workspaceHref("/tasks", params, { edit: "t1" })).toBe(
      "/tasks?q=lab&status=todo&edit=t1"
    );
    expect(workspaceHref("/tasks", params, "new")).toBe(
      "/tasks?q=lab&status=todo&new=1"
    );
    expect(workspaceHref("/tasks", params, null)).toBe(
      "/tasks?q=lab&status=todo"
    );
  });
  it("drops empty values, reset and repeated values beyond the first", () => {
    expect(
      workspaceHref("/notes", { q: "", tag: ["a", "b"], reset: "1" }, null)
    ).toBe("/notes?tag=a");
    expect(workspaceHref("/notes", {}, null)).toBe("/notes");
  });
});

describe("safeWorkspaceReturn", () => {
  it("allows only paths inside the workspace", () => {
    expect(safeWorkspaceReturn("/notes?q=a", "/notes")).toBe("/notes?q=a");
    expect(safeWorkspaceReturn("/notes", "/notes")).toBe("/notes");
    expect(safeWorkspaceReturn("https://evil.example", "/notes")).toBe(
      "/notes"
    );
    expect(safeWorkspaceReturn("/notesx", "/notes")).toBe("/notes");
    expect(safeWorkspaceReturn("//evil.example", "/notes")).toBe("/notes");
    expect(safeWorkspaceReturn("/notes?q=a#x", "/notes")).toBe("/notes");
    expect(safeWorkspaceReturn(null, "/notes")).toBe("/notes");
  });
});
