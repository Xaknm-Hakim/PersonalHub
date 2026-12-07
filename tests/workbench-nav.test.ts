import { describe, expect, it } from "vitest";
import { captureHref, isActiveRoute, navItems } from "@/lib/navigation";
import {
  activeDestination,
  isMoreActive,
  mobileBar,
  moreDestinations,
  primaryDestinations
} from "@/lib/workbench-nav";

const knownRoutes = new Set(navItems.map((item) => item.href));

describe("workbench navigation model", () => {
  it("orders the primary rail", () => {
    expect(primaryDestinations.map((d) => [d.label, d.href])).toEqual([
      ["Today", "/"],
      ["Inbox", "/tasks"],
      ["Plan", "/timeline"],
      ["Projects", "/projects"],
      ["Notes", "/notes"],
      ["Calendar", "/calendar"]
    ]);
  });

  it("flags Inbox and Plan as temporary and nothing else", () => {
    const temporary = [...primaryDestinations, ...moreDestinations]
      .filter((d) => d.temporary)
      .map((d) => d.label);
    expect(temporary).toEqual(["Inbox", "Plan"]);
  });

  it("puts Tasks, Assignments, Tags and Settings under More", () => {
    expect(moreDestinations.map((d) => d.label)).toEqual([
      "Tasks",
      "Assignments",
      "Tags",
      "Settings"
    ]);
  });

  it("links only to routes that already exist", () => {
    for (const d of [...primaryDestinations, ...moreDestinations]) {
      expect(knownRoutes.has(d.href), d.href).toBe(true);
    }
  });

  it("defines the mobile bar", () => {
    expect(mobileBar.map((e) => e.label)).toEqual([
      "Today",
      "Tasks",
      "Capture",
      "Calendar",
      "More"
    ]);
    const capture = mobileBar.find((e) => e.kind === "capture");
    expect(capture && "href" in capture ? capture.href : null).toBe(
      captureHref
    );
  });

  it("matches active routes", () => {
    expect(isActiveRoute("/", "/")).toBe(true);
    expect(isActiveRoute("/tasks", "/")).toBe(false);
    expect(isActiveRoute("/projects/abc", "/projects")).toBe(true);
    expect(isActiveRoute("/projectsx", "/projects")).toBe(false);
    expect(activeDestination("/notes/1", primaryDestinations)?.label).toBe(
      "Notes"
    );
  });

  it("marks More active only for secondary destinations", () => {
    expect(isMoreActive("/settings")).toBe(true);
    expect(isMoreActive("/tasks")).toBe(false);
    expect(isMoreActive("/")).toBe(false);
  });
});
