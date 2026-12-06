import { describe, expect, it } from "vitest";
import {
  captureHref,
  isActiveRoute,
  mobileBarHrefs,
  moreHrefs,
  navItems
} from "@/lib/navigation";

describe("navigation contract", () => {
  it("keeps every existing module destination", () => {
    expect(navItems.map((item) => item.href)).toEqual([
      "/",
      "/tasks",
      "/assignments",
      "/projects",
      "/notes",
      "/tags",
      "/timeline",
      "/calendar",
      "/settings"
    ]);
  });

  it("makes every destination reachable on mobile", () => {
    const barTargets = [
      mobileBarHrefs.today,
      mobileBarHrefs.tasks,
      mobileBarHrefs.calendar,
      ...moreHrefs
    ];
    const all = navItems.map((item) => item.href).sort();
    expect([...barTargets].sort()).toEqual(all);
  });

  it("points Capture at the Tasks capture field", () => {
    expect(captureHref).toBe("/tasks#quick-title");
  });
});

describe("active route", () => {
  it("matches the dashboard only exactly", () => {
    expect(isActiveRoute("/", "/")).toBe(true);
    expect(isActiveRoute("/tasks", "/")).toBe(false);
  });

  it("matches a module and its nested routes, but not a prefix sibling", () => {
    expect(isActiveRoute("/tasks", "/tasks")).toBe(true);
    expect(isActiveRoute("/tasks/abc123", "/tasks")).toBe(true);
    expect(isActiveRoute("/tasks-archive", "/tasks")).toBe(false);
    expect(isActiveRoute("/calendar", "/tasks")).toBe(false);
  });
});
