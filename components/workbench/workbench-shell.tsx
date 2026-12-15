"use client";

import * as React from "react";
import Link from "next/link";
import { WorkbenchUndoProvider } from "@/components/workbench/undo-toast";
import { usePathname } from "next/navigation";
import {
  CalendarDays,
  CheckSquare,
  Clock3,
  LayoutGrid,
  FileText,
  FolderKanban,
  Home,
  Inbox,
  ListTodo,
  LogOut,
  MoreHorizontal,
  Plus,
  Settings,
  Tags,
  type LucideIcon
} from "lucide-react";
import { logoutAction } from "@/app/login/actions";
import { CommandPalette, PaletteTrigger } from "@/components/command-palette";
import {
  CaptureOverlay,
  requestCapture
} from "@/components/workbench/capture-overlay";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { readPreference, writePreference } from "@/lib/browser-storage";
import {
  motionPreferences,
  parseMotionPreference,
  type MotionPreference
} from "@/lib/motion";
import { trapTab } from "@/lib/focus-trap";
import { layerIds, layers } from "@/lib/layer-stack";
import {
  currentItemIndex,
  mobileMoreDestinations,
  mobileMoreOwnsPage,
  railOwnsPage,
  mobileBar,
  moreDestinations,
  motionStorageKey,
  primaryDestinations,
  type MobileBarEntry,
  type WorkbenchDestination,
  type WorkbenchIconName
} from "@/lib/workbench-nav";
import { cn } from "@/lib/utils";

const icons: Record<WorkbenchIconName, LucideIcon> = {
  today: Home,
  inbox: Inbox,
  plan: Clock3,
  brainer: LayoutGrid,
  projects: FolderKanban,
  notes: FileText,
  calendar: CalendarDays,
  tasks: CheckSquare,
  assignments: ListTodo,
  tags: Tags,
  settings: Settings
};

const motionLabels: Record<MotionPreference, string> = {
  standard: "Standard",
  system: "System",
  off: "Off"
};

const focusRing =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function applyMotion(preference: MotionPreference) {
  document.documentElement.dataset.motion = preference;
}

function MotionControl({ className }: { className?: string }) {
  const [preference, setPreference] =
    React.useState<MotionPreference>("system");

  React.useEffect(() => {
    const saved = parseMotionPreference(readPreference(motionStorageKey));
    setPreference(saved);
    applyMotion(saved);
  }, []);

  const choose = (next: MotionPreference) => {
    setPreference(next);
    writePreference(motionStorageKey, next);
    applyMotion(next);
  };

  return (
    <fieldset className={cn("min-w-0", className)}>
      <legend className="mb-1 text-xs font-medium text-muted-foreground">
        Motion
      </legend>
      <div className="grid grid-cols-3 gap-1 rounded-md border p-1">
        {motionPreferences
          .slice()
          .sort((a, b) => order(a) - order(b))
          .map((value) => (
            <label
              key={value}
              className={cn(
                "flex min-h-9 cursor-pointer items-center justify-center rounded px-2 text-xs font-medium has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                preference === value
                  ? "bg-accent text-accent-foreground"
                  : "text-muted-foreground hover:bg-muted"
              )}
            >
              <input
                type="radio"
                name="workbench-motion"
                value={value}
                checked={preference === value}
                onChange={() => choose(value)}
                className="sr-only"
              />
              {motionLabels[value]}
            </label>
          ))}
      </div>
    </fieldset>
  );
}

function order(value: MotionPreference) {
  return ["standard", "system", "off"].indexOf(value);
}

function RailLink({
  item,
  active
}: {
  item: WorkbenchDestination;
  active: boolean;
}) {
  const Icon = icons[item.icon];
  return (
    <Link
      href={item.href}
      aria-current={active ? "page" : undefined}
      title={item.temporary ? `${item.label} (temporary view)` : item.label}
      className={cn(
        "flex min-h-12 w-14 flex-col items-center justify-center gap-0.5 rounded-lg px-1 text-[11px] font-medium",
        focusRing,
        active
          ? "bg-accent text-accent-foreground"
          : "text-muted-foreground hover:bg-muted hover:text-foreground"
      )}
    >
      <Icon className="h-5 w-5" aria-hidden="true" />
      <span className="max-w-full truncate">{item.label}</span>
    </Link>
  );
}

function MoreLink({
  item,
  current,
  onNavigate
}: {
  item: WorkbenchDestination;
  current: boolean;
  onNavigate: () => void;
}) {
  const Icon = icons[item.icon];
  return (
    <li className="min-w-0">
      <Link
        href={item.href}
        onClick={onNavigate}
        aria-current={current ? "page" : undefined}
        title={item.temporary ? `${item.label} (temporary view)` : item.label}
        className={cn(
          "flex min-h-12 items-center gap-3 rounded-md px-3 py-2 text-sm font-medium",
          focusRing,
          current
            ? "bg-accent text-accent-foreground"
            : "text-foreground hover:bg-muted"
        )}
      >
        <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
        <span className="min-w-0 truncate">{item.label}</span>
      </Link>
    </li>
  );
}

function MoreDialog({
  dialogRef,
  pathname,
  onClose
}: {
  dialogRef: React.RefObject<HTMLDialogElement | null>;
  pathname: string;
  onClose: () => void;
}) {
  // Each list marks at most one current item. On desktop the rail owns the page
  // when it has a match, so More marks nothing.
  const desktopCurrent = railOwnsPage(pathname)
    ? -1
    : currentItemIndex(pathname, moreDestinations);
  const mobileCurrent = currentItemIndex(pathname, mobileMoreDestinations);
  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="workbench-more-title"
      onKeyDown={(event) => trapTab(event.nativeEvent, event.currentTarget)}
      onCancel={(event) => {
        if (!layers.ownsEscape(layerIds.more)) event.preventDefault();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className="fixed inset-x-0 bottom-0 top-auto m-0 w-full max-w-none rounded-t-xl border-x-0 border-b-0 border-t bg-card p-0 text-card-foreground shadow-lg backdrop:bg-black/40 lg:inset-y-auto lg:bottom-4 lg:left-[84px] lg:right-auto lg:w-72 lg:rounded-xl lg:border"
    >
      <div className="max-h-[80vh] overflow-y-auto pb-[env(safe-area-inset-bottom)]">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <h2
            id="workbench-more-title"
            className="font-display text-lg font-medium"
          >
            More
          </h2>
          <button
            type="button"
            onClick={onClose}
            className={cn(
              "min-h-11 rounded-md px-3 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground",
              focusRing
            )}
          >
            Close
          </button>
        </div>
        <ul className="grid grid-cols-2 gap-1 p-3 lg:hidden">
          {mobileMoreDestinations.map((item, index) => (
            <MoreLink
              key={`${item.href}-${item.label}`}
              item={item}
              current={index === mobileCurrent}
              onNavigate={onClose}
            />
          ))}
        </ul>
        <ul className="hidden gap-1 p-3 lg:grid">
          {moreDestinations.map((item, index) => (
            <MoreLink
              key={`${item.href}-${item.label}`}
              item={item}
              current={index === desktopCurrent}
              onNavigate={onClose}
            />
          ))}
        </ul>
        <div className="space-y-3 border-t p-3">
          <MotionControl />
          <div className="flex items-center gap-2 lg:hidden">
            <ThemeToggle />
            <form action={logoutAction}>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Sign out"
                title="Sign out"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
              </Button>
            </form>
          </div>
        </div>
      </div>
    </dialog>
  );
}

/**
 * The v5 Workbench application shell: a compact rail on desktop, a bottom bar
 * on mobile, a top bar with command and capture entry points, and an optional
 * inspector column. Page content is rendered unchanged; Inbox and Plan point at
 * existing routes until their Workbench phases.
 */
export function WorkbenchShell({
  children,
  inspector
}: {
  children: React.ReactNode;
  inspector?: React.ReactNode;
}) {
  const pathname = usePathname();
  const dialogRef = React.useRef<HTMLDialogElement>(null);
  const triggerRef = React.useRef<HTMLElement | null>(null);
  const primaryIndex = currentItemIndex(pathname, primaryDestinations);
  const currentPrimary = primaryDestinations[primaryIndex];
  const desktopMoreActive =
    !railOwnsPage(pathname) &&
    currentItemIndex(pathname, moreDestinations) !== -1;
  const barLinks = mobileBar.filter(
    (entry): entry is Extract<MobileBarEntry, { kind: "link" }> =>
      entry.kind === "link"
  );
  const currentBarLink = barLinks[currentItemIndex(pathname, barLinks)];
  const mobileMoreActive = mobileMoreOwnsPage(pathname);

  React.useEffect(() => {
    applyMotion(parseMotionPreference(readPreference(motionStorageKey)));
  }, []);

  const openMore = () => {
    triggerRef.current = document.activeElement as HTMLElement | null;
    layers.push(layerIds.more);
    dialogRef.current?.showModal();
  };
  const closeMore = () => dialogRef.current?.close();

  // Every close path (Close button, backdrop, Escape, navigation) fires the
  // dialog's close event, so focus returns to the control that opened it here.
  React.useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const restoreFocus = () => {
      layers.remove(layerIds.more);
      const trigger = triggerRef.current;
      triggerRef.current = null;
      if (trigger && document.contains(trigger)) trigger.focus();
    };
    dialog.addEventListener("close", restoreFocus);
    return () => dialog.removeEventListener("close", restoreFocus);
  }, []);

  return (
    <WorkbenchUndoProvider>
      <div className="min-h-screen lg:grid lg:grid-cols-[72px_minmax(0,1fr)]">
        <a
          href="#main"
          className="sr-only z-50 rounded-md bg-card px-3 py-2 text-sm font-medium shadow focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:inline-flex focus:min-h-11 focus:items-center focus:outline-none focus:ring-2 focus:ring-ring"
        >
          Skip to content
        </a>

        <aside
          aria-label="Workbench"
          className="hidden border-r bg-card lg:sticky lg:top-0 lg:flex lg:h-screen lg:flex-col lg:items-center lg:gap-1 lg:overflow-y-auto lg:py-3"
        >
          <Link
            href="/"
            aria-label="PersonalHub home"
            className={cn(
              "mb-2 flex h-10 w-10 items-center justify-center rounded-lg bg-primary font-display text-sm font-medium text-primary-foreground",
              focusRing
            )}
          >
            PH
          </Link>
          <nav
            aria-label="Primary"
            className="flex flex-col items-center gap-1"
          >
            {primaryDestinations.map((item) => (
              <RailLink
                key={`${item.href}-${item.label}`}
                item={item}
                active={currentPrimary === item}
              />
            ))}
          </nav>
          <div className="mt-auto flex flex-col items-center gap-1">
            <ThemeToggle />
            <form action={logoutAction}>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Sign out"
                title="Sign out"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
              </Button>
            </form>
            <button
              type="button"
              onClick={openMore}
              aria-haspopup="dialog"
              aria-current={desktopMoreActive ? "true" : undefined}
              className={cn(
                "flex min-h-12 w-14 flex-col items-center justify-center gap-0.5 rounded-lg px-1 text-[11px] font-medium",
                focusRing,
                desktopMoreActive
                  ? "bg-accent text-accent-foreground"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              )}
            >
              <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
              <span>More</span>
            </button>
          </div>
        </aside>

        <div
          className={cn(
            "flex min-w-0 flex-col",
            inspector ? "xl:grid xl:grid-cols-[minmax(0,1fr)_380px]" : ""
          )}
        >
          <div className="min-w-0">
            <header className="sticky top-0 z-30 flex items-center gap-2 border-b bg-background/95 px-4 py-2 backdrop-blur lg:px-8">
              <div className="min-w-0 flex-1 lg:max-w-sm">
                <PaletteTrigger variant="row" className="hidden lg:flex" />
                <PaletteTrigger variant="search" className="lg:hidden" />
              </div>
              <div className="hidden flex-1 lg:block" />
              <button
                type="button"
                onClick={() => requestCapture()}
                aria-haspopup="dialog"
                className={cn(
                  "hidden min-h-9 items-center gap-2 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:opacity-90 lg:inline-flex",
                  focusRing
                )}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Capture
              </button>
            </header>
            <main
              id="main"
              tabIndex={-1}
              className="mx-auto w-full min-w-0 max-w-7xl px-5 py-6 pb-28 focus:outline-none lg:px-8 lg:pb-6"
            >
              {children}
            </main>
          </div>
          {inspector ? (
            <aside
              aria-label="Inspector"
              className="hidden min-w-0 border-l bg-card xl:sticky xl:top-0 xl:block xl:h-screen xl:overflow-y-auto"
            >
              {inspector}
            </aside>
          ) : null}
        </div>

        <nav
          aria-label="Mobile"
          className="fixed inset-x-0 bottom-0 z-40 border-t bg-card pb-[env(safe-area-inset-bottom)] lg:hidden"
        >
          <ul className="mx-auto grid max-w-md grid-cols-5 items-end px-2">
            {mobileBar.map((entry) => {
              if (entry.kind === "capture") {
                return (
                  <li key="capture" className="flex justify-center">
                    <button
                      type="button"
                      onClick={() => requestCapture()}
                      aria-haspopup="dialog"
                      aria-label="Capture a task"
                      className={cn(
                        "-mt-5 flex h-14 w-14 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                        focusRing
                      )}
                    >
                      <Plus className="h-6 w-6" aria-hidden="true" />
                    </button>
                  </li>
                );
              }
              if (entry.kind === "more") {
                return (
                  <li key="more" className="flex">
                    <button
                      type="button"
                      onClick={openMore}
                      aria-haspopup="dialog"
                      aria-current={mobileMoreActive ? "true" : undefined}
                      className={cn(
                        "flex min-h-14 min-w-14 flex-1 flex-col items-center justify-center gap-0.5 rounded-md px-1 text-xs font-medium",
                        focusRing,
                        mobileMoreActive
                          ? "text-primary"
                          : "text-muted-foreground hover:text-foreground"
                      )}
                    >
                      <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
                      <span>{entry.label}</span>
                    </button>
                  </li>
                );
              }
              const Icon = icons[entry.icon];
              const active = entry === currentBarLink;
              return (
                <li key={entry.href} className="flex">
                  <Link
                    href={entry.href}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "flex min-h-14 min-w-14 flex-1 flex-col items-center justify-center gap-0.5 rounded-md px-1 text-xs font-medium",
                      focusRing,
                      active
                        ? "text-primary"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    <Icon className="h-5 w-5" aria-hidden="true" />
                    <span>{entry.label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        <MoreDialog
          dialogRef={dialogRef}
          pathname={pathname}
          onClose={closeMore}
        />
        <CommandPalette workbench />
        <CaptureOverlay />
      </div>
    </WorkbenchUndoProvider>
  );
}
