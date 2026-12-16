import { describe, expect, it } from "vitest";
import { captureHref, isActiveRoute, navItems } from "@/lib/navigation";
import {
  currentItemIndex,
  mobileBar,
  mobileMoreDestinations,
  mobileMoreOwnsPage,
  moreDestinations,
  primaryDestinations,
  railOwnsPage
} from "@/lib/workbench-nav";

const knownRoutes = new Set(navItems.map((item) => item.href));
const labels = (items: readonly { label: string }[]) =>
  items.map((d) => d.label);
const currentLabel = (
  path: string,
  items: readonly { label: string; href: string }[]
) => {
  const index = currentItemIndex(path, items);
  return index === -1 ? null : items[index].label;
};

describe("workbench navigation model", () => {
  it("orders the primary rail", () => {
    expect(primaryDestinations.map((d) => [d.label, d.href])).toEqual([
      ["Today", "/"],
      ["Inbox", "/inbox"],
      ["Plan", "/planning"],
      ["Brainer", "/brainer"],
      ["Projects", "/projects"],
      ["Notes", "/notes"],
      ["Calendar", "/calendar"]
    ]);
  });

  it("marks no destination as a temporary view once Plan has its own workspace", () => {
    const temporary = [
      ...primaryDestinations,
      ...mobileMoreDestinations,
      ...moreDestinations
    ].filter((d) => d.temporary);
    expect(temporary).toEqual([]);
  });

  it("keeps Timeline reachable on desktop and on mobile beside the dedicated Plan workspace", () => {
    expect(labels(moreDestinations)).toContain("Timeline");
    expect(labels(mobileMoreDestinations)).toContain("Timeline");
  });

  it("gives the mobile More sheet every module that is not on the bottom bar", () => {
    expect(labels(mobileMoreDestinations)).toEqual([
      "Self",
      "Inbox",
      "Plan",
      "Projects",
      "Notes",
      "Timeline",
      "Assignments",
      "Tags",
      "Settings"
    ]);
    const barLabels = mobileBar.map((e) => e.label);
    expect(labels(mobileMoreDestinations)).not.toContain("Tasks");
    expect(barLabels).toContain("Tasks");
  });

  it("puts the secondary modules under desktop More without repeating the rail", () => {
    expect(labels(moreDestinations)).toEqual([
      "Self",
      "Tasks",
      "Timeline",
      "Assignments",
      "Tags",
      "Settings"
    ]);
  });

  it("covers every existing module on either navigation surface", () => {
    const covered = new Set(
      [
        ...primaryDestinations,
        ...moreDestinations,
        ...mobileMoreDestinations,
        ...mobileBar.flatMap((e) => ("href" in e ? [{ href: e.href }] : []))
      ].map((d) => d.href)
    );
    for (const item of navItems)
      expect(covered.has(item.href), item.href).toBe(true);
  });

  it("links only to existing routes, plus the Workbench-owned /inbox, /planning, /brainer and /self routes", () => {
    const workbenchOwned = new Set([
      "/inbox",
      "/planning",
      "/brainer",
      "/self"
    ]);
    for (const d of [
      ...primaryDestinations,
      ...moreDestinations,
      ...mobileMoreDestinations
    ]) {
      expect(
        knownRoutes.has(d.href) || workbenchOwned.has(d.href),
        d.href
      ).toBe(true);
    }
  });

  it("defines the five-position mobile bar", () => {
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

  it("matches active routes by section", () => {
    expect(isActiveRoute("/", "/")).toBe(true);
    expect(isActiveRoute("/tasks", "/")).toBe(false);
    expect(isActiveRoute("/projects/abc", "/projects")).toBe(true);
    expect(isActiveRoute("/projectsx", "/projects")).toBe(false);
  });

  it("marks exactly one rail item current; /tasks is no longer mapped to Inbox", () => {
    expect(currentLabel("/inbox", primaryDestinations)).toBe("Inbox");
    expect(currentLabel("/tasks", primaryDestinations)).toBeNull();
    expect(currentLabel("/planning", primaryDestinations)).toBe("Plan");
    expect(currentLabel("/timeline", primaryDestinations)).toBeNull();
    expect(currentLabel("/notes/1", primaryDestinations)).toBe("Notes");
    expect(currentLabel("/settings", primaryDestinations)).toBeNull();
  });

  it("marks no desktop More item when the rail already owns the page", () => {
    expect(railOwnsPage("/tasks")).toBe(false);
    expect(railOwnsPage("/inbox")).toBe(true);
    expect(currentLabel("/tasks", moreDestinations)).toBe("Tasks");
    expect(railOwnsPage("/settings")).toBe(false);
    expect(currentLabel("/settings", moreDestinations)).toBe("Settings");
  });

  it("marks Plan and Timeline separately now that they are different routes", () => {
    expect(currentLabel("/planning", mobileMoreDestinations)).toBe("Plan");
    expect(currentLabel("/timeline", mobileMoreDestinations)).toBe("Timeline");
    expect(railOwnsPage("/timeline")).toBe(false);
    expect(currentLabel("/timeline", moreDestinations)).toBe("Timeline");
    expect(currentLabel("/inbox", mobileMoreDestinations)).toBe("Inbox");
  });

  it("highlights the mobile More button only when no bar link represents the page", () => {
    expect(mobileMoreOwnsPage("/tasks")).toBe(false);
    expect(mobileMoreOwnsPage("/inbox")).toBe(true);
    expect(mobileMoreOwnsPage("/timeline")).toBe(true);
    expect(mobileMoreOwnsPage("/planning")).toBe(true);
    expect(mobileMoreOwnsPage("/")).toBe(false);
    expect(mobileMoreOwnsPage("/settings")).toBe(true);
  });
});
