import {
  CalendarDays,
  CheckSquare,
  Clock3,
  FileText,
  FolderKanban,
  Home,
  ListTodo,
  Settings,
  Tags,
  type LucideIcon
} from "lucide-react";

export type NavItem = { href: string; label: string; icon: LucideIcon };

/** Every module destination. Routes are part of the functional contract and must not change. */
export const navItems: NavItem[] = [
  { href: "/", label: "Dashboard", icon: Home },
  { href: "/tasks", label: "Tasks", icon: CheckSquare },
  { href: "/assignments", label: "Assignments", icon: ListTodo },
  { href: "/projects", label: "Projects", icon: FolderKanban },
  { href: "/notes", label: "Notes", icon: FileText },
  { href: "/tags", label: "Tags", icon: Tags },
  { href: "/timeline", label: "Timeline", icon: Clock3 },
  { href: "/calendar", label: "Calendar", icon: CalendarDays },
  { href: "/settings", label: "Settings", icon: Settings }
];

/** Mobile bottom bar: Today, Tasks, [Capture], Calendar, More. */
export const mobileBarHrefs = {
  today: "/",
  tasks: "/tasks",
  calendar: "/calendar"
} as const;

/** Capture opens the task form on the Tasks page and focuses its title field. */
export const captureHref = "/tasks#quick-title";

/** Destinations that live behind the More sheet on mobile. */
export const moreHrefs = [
  "/assignments",
  "/projects",
  "/notes",
  "/tags",
  "/timeline",
  "/settings"
] as const;

export function navItemFor(href: string): NavItem {
  const item = navItems.find((entry) => entry.href === href);
  if (!item) throw new Error(`Unknown navigation destination ${href}`);
  return item;
}

/** The dashboard matches only exactly; other modules match their section and its children. */
export function isActiveRoute(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}
