import { captureHref, isActiveRoute } from "@/lib/navigation";

/**
 * Navigation model for the v5 Workbench shell. Pure data and functions, with
 * no React, so it can be unit tested. Every href is an existing route or a Workbench-owned route (/inbox, /planning); the
 * Workbench never invents or moves a route. Icons are named here and mapped to
 * components in the shell.
 */
export type WorkbenchIconName =
  | "today"
  | "inbox"
  | "plan"
  | "brainer"
  | "projects"
  | "notes"
  | "calendar"
  | "tasks"
  | "assignments"
  | "tags"
  | "settings";

export type WorkbenchDestination = {
  href: string;
  label: string;
  icon: WorkbenchIconName;
  /** True when the route shows existing v4.0 content until its Workbench phase. */
  temporary: boolean;
  /** The phase that replaces the temporary content. */
  replacedIn?: string;
};

export const primaryDestinations: readonly WorkbenchDestination[] = [
  { href: "/", label: "Today", icon: "today", temporary: false },
  {
    href: "/inbox",
    label: "Inbox",
    icon: "inbox",
    temporary: false
  },
  { href: "/planning", label: "Plan", icon: "plan", temporary: false },
  { href: "/brainer", label: "Brainer", icon: "brainer", temporary: false },
  { href: "/projects", label: "Projects", icon: "projects", temporary: false },
  { href: "/notes", label: "Notes", icon: "notes", temporary: false },
  { href: "/calendar", label: "Calendar", icon: "calendar", temporary: false }
];

/** Desktop More dialog: destinations that are not in the rail. Timeline stays reachable here beside the dedicated Plan workspace. */
export const moreDestinations: readonly WorkbenchDestination[] = [
  { href: "/self", label: "Self", icon: "today", temporary: false },
  { href: "/tasks", label: "Tasks", icon: "tasks", temporary: false },
  { href: "/timeline", label: "Timeline", icon: "plan", temporary: false },
  {
    href: "/assignments",
    label: "Assignments",
    icon: "assignments",
    temporary: false
  },
  { href: "/tags", label: "Tags", icon: "tags", temporary: false },
  { href: "/settings", label: "Settings", icon: "settings", temporary: false }
];

/**
 * Mobile More sheet: every workspace that is not on the fixed bottom bar, so
 * each module is reachable on a phone without the command palette. Tasks,
 * Today and Calendar stay on the bar and are not repeated here.
 */
export const mobileMoreDestinations: readonly WorkbenchDestination[] = [
  { href: "/self", label: "Self", icon: "today", temporary: false },
  {
    href: "/inbox",
    label: "Inbox",
    icon: "inbox",
    temporary: false
  },
  { href: "/planning", label: "Plan", icon: "plan", temporary: false },
  { href: "/projects", label: "Projects", icon: "projects", temporary: false },
  { href: "/notes", label: "Notes", icon: "notes", temporary: false },
  { href: "/timeline", label: "Timeline", icon: "plan", temporary: false },
  {
    href: "/assignments",
    label: "Assignments",
    icon: "assignments",
    temporary: false
  },
  { href: "/tags", label: "Tags", icon: "tags", temporary: false },
  { href: "/settings", label: "Settings", icon: "settings", temporary: false }
];

export type MobileBarEntry =
  | { kind: "link"; href: string; label: string; icon: WorkbenchIconName }
  | { kind: "capture"; href: string; label: string }
  | { kind: "more"; label: string };

export const mobileBar: readonly MobileBarEntry[] = [
  { kind: "link", href: "/", label: "Today", icon: "today" },
  { kind: "link", href: "/tasks", label: "Tasks", icon: "tasks" },
  { kind: "capture", href: captureHref, label: "Capture" },
  { kind: "link", href: "/calendar", label: "Calendar", icon: "calendar" },
  { kind: "more", label: "More" }
];

/**
 * Index of the single item that represents the current page within one list,
 * or -1. "/" matches only itself. Other routes match their section and its
 * children, and the longest match wins, so ties (two items on one route) go to
 * the first listed item. Only this one item is marked current.
 */
export function currentItemIndex(
  pathname: string,
  items: readonly { href: string }[]
): number {
  let best = -1;
  let bestLength = -1;
  items.forEach((item, index) => {
    if (!isActiveRoute(pathname, item.href)) return;
    if (item.href.length > bestLength) {
      best = index;
      bestLength = item.href.length;
    }
  });
  return best;
}

/** True when the rail already marks a destination, so the desktop More list marks none. */
export function railOwnsPage(pathname: string): boolean {
  return currentItemIndex(pathname, primaryDestinations) !== -1;
}

/** Mobile: the More button is current only when no bottom-bar link represents the page. */
export function mobileMoreOwnsPage(pathname: string): boolean {
  const barLinks = mobileBar.flatMap((entry) =>
    entry.kind === "link" || entry.kind === "capture"
      ? [{ href: entry.href }]
      : []
  );
  return (
    currentItemIndex(pathname, barLinks) === -1 &&
    currentItemIndex(pathname, mobileMoreDestinations) !== -1
  );
}

export const motionStorageKey = "personalhub-motion";
