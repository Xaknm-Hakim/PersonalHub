import { captureHref, isActiveRoute } from "@/lib/navigation";

/**
 * Navigation model for the v5 Workbench shell. Pure data and functions, with
 * no React, so it can be unit tested. Every href is an existing route; the
 * Workbench never invents or moves a route. Icons are named here and mapped to
 * components in the shell.
 */
export type WorkbenchIconName =
  | "today"
  | "inbox"
  | "plan"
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
    href: "/tasks",
    label: "Inbox",
    icon: "inbox",
    temporary: true,
    replacedIn: "Phase C"
  },
  {
    href: "/timeline",
    label: "Plan",
    icon: "plan",
    temporary: true,
    replacedIn: "Phase E"
  },
  { href: "/projects", label: "Projects", icon: "projects", temporary: false },
  { href: "/notes", label: "Notes", icon: "notes", temporary: false },
  { href: "/calendar", label: "Calendar", icon: "calendar", temporary: false }
];

export const moreDestinations: readonly WorkbenchDestination[] = [
  { href: "/tasks", label: "Tasks", icon: "tasks", temporary: false },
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
 * Two destinations share /tasks (Inbox and Tasks). On /tasks the rail marks
 * Inbox only, and More marks Tasks, so exactly one rail item is current.
 */
export function activeDestination(
  pathname: string,
  destinations: readonly WorkbenchDestination[]
): WorkbenchDestination | undefined {
  return destinations.find((item) => isActiveRoute(pathname, item.href));
}

export function isMoreActive(pathname: string): boolean {
  return (
    !activeDestination(pathname, primaryDestinations) &&
    moreDestinations.some((item) => isActiveRoute(pathname, item.href))
  );
}

export const motionStorageKey = "personalhub-motion";
