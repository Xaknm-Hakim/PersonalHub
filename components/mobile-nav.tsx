"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { LogOut, MoreHorizontal, Plus } from "lucide-react";
import { logoutAction } from "@/app/login/actions";
import {
  captureHref,
  isActiveRoute,
  mobileBarHrefs,
  moreHrefs,
  navItemFor
} from "@/lib/navigation";
import { cn } from "@/lib/utils";

function BarLink({
  href,
  label,
  icon: Icon,
  active
}: {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  active: boolean;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex min-h-14 min-w-14 flex-1 flex-col items-center justify-center gap-0.5 rounded-md px-1 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        active ? "text-primary" : "text-muted-foreground hover:text-foreground"
      )}
    >
      <Icon className="h-5 w-5" aria-hidden="true" />
      <span>{label}</span>
    </Link>
  );
}

/**
 * Mobile bottom navigation. Shown below the lg breakpoint only. Capture sits
 * in the centre; the rest of the modules open from the More sheet, a native
 * modal dialog (Escape closes it and focus returns to the trigger).
 */
export function MobileNav() {
  const pathname = usePathname();
  const dialogRef = React.useRef<HTMLDialogElement>(null);
  const moreActive = moreHrefs.some((href) => isActiveRoute(pathname, href));
  const today = navItemFor(mobileBarHrefs.today);
  const tasks = navItemFor(mobileBarHrefs.tasks);
  const calendar = navItemFor(mobileBarHrefs.calendar);

  const openMore = () => dialogRef.current?.showModal();
  const closeMore = () => dialogRef.current?.close();

  return (
    <>
      <nav
        aria-label="Primary"
        className="fixed inset-x-0 bottom-0 z-40 border-t bg-card pb-[env(safe-area-inset-bottom)] lg:hidden"
      >
        <ul className="mx-auto grid max-w-md grid-cols-5 items-end px-2">
          <li className="flex">
            <BarLink
              href={today.href}
              label={today.label}
              icon={today.icon}
              active={isActiveRoute(pathname, today.href)}
            />
          </li>
          <li className="flex">
            <BarLink
              href={tasks.href}
              label={tasks.label}
              icon={tasks.icon}
              active={isActiveRoute(pathname, tasks.href)}
            />
          </li>
          <li className="flex justify-center">
            <Link
              href={captureHref}
              onClick={(event) => {
                // Already on Tasks: focus the field directly, since the mount-time hash check will not run again.
                if (pathname !== "/tasks") return;
                event.preventDefault();
                history.replaceState(null, "", captureHref);
                document.getElementById("quick-title")?.focus();
              }}
              aria-label="Capture a task"
              className="-mt-5 flex h-14 w-14 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            >
              <Plus className="h-6 w-6" aria-hidden="true" />
            </Link>
          </li>
          <li className="flex">
            <BarLink
              href={calendar.href}
              label={calendar.label}
              icon={calendar.icon}
              active={isActiveRoute(pathname, calendar.href)}
            />
          </li>
          <li className="flex">
            <button
              type="button"
              onClick={openMore}
              aria-haspopup="dialog"
              aria-current={moreActive ? "true" : undefined}
              className={cn(
                "flex min-h-14 min-w-14 flex-1 flex-col items-center justify-center gap-0.5 rounded-md px-1 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                moreActive
                  ? "text-primary"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
              <span>More</span>
            </button>
          </li>
        </ul>
      </nav>

      <dialog
        ref={dialogRef}
        aria-labelledby="more-sheet-title"
        onClick={(event) => {
          // A click on the backdrop lands on the dialog element itself.
          if (event.target === event.currentTarget) closeMore();
        }}
        className="fixed inset-x-0 bottom-0 top-auto m-0 w-full max-w-none rounded-t-xl border-x-0 border-b-0 border-t bg-card p-0 text-card-foreground shadow-lg backdrop:bg-black/40 lg:hidden"
      >
        <div className="pb-[env(safe-area-inset-bottom)]">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <h2
              id="more-sheet-title"
              className="font-display text-lg font-medium"
            >
              More
            </h2>
            <button
              type="button"
              onClick={closeMore}
              className="rounded-md px-3 py-2 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Close
            </button>
          </div>
          <ul className="grid grid-cols-2 gap-1 p-3">
            {moreHrefs.map((href) => {
              const item = navItemFor(href);
              const Icon = item.icon;
              const active = isActiveRoute(pathname, href);
              return (
                <li key={href}>
                  <Link
                    href={href}
                    onClick={closeMore}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "flex min-h-12 items-center gap-3 rounded-md px-3 py-2 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      active
                        ? "bg-accent text-accent-foreground"
                        : "text-foreground hover:bg-muted"
                    )}
                  >
                    <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
          <form action={logoutAction} className="border-t p-3">
            <button
              type="submit"
              className="flex min-h-12 w-full items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <LogOut className="h-5 w-5" aria-hidden="true" />
              Sign out
            </button>
          </form>
        </div>
      </dialog>
    </>
  );
}
