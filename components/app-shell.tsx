"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { LogOut, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { CommandPalette, PaletteTrigger } from "@/components/command-palette";
import { MobileNav } from "@/components/mobile-nav";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { readPreference, writePreference } from "@/lib/browser-storage";
import { isActiveRoute, navItems } from "@/lib/navigation";
import { logoutAction } from "@/app/login/actions";

const sidebarStorageKey = "personalhub-sidebar-open";

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [sidebarOpen, setSidebarOpen] = React.useState(true);

  React.useEffect(() => {
    const saved = readPreference(sidebarStorageKey);
    if (saved === "false") setSidebarOpen(false);
  }, []);

  const toggleSidebar = React.useCallback(() => {
    setSidebarOpen((current) => {
      const next = !current;
      writePreference(sidebarStorageKey, String(next));
      return next;
    });
  }, []);

  return (
    <div
      className={cn(
        "min-h-screen lg:grid",
        sidebarOpen ? "lg:grid-cols-[272px_1fr]" : "lg:grid-cols-[64px_1fr]"
      )}
    >
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-card px-3 py-2 text-sm font-medium shadow focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:inline-flex focus:min-h-11 focus:items-center focus:outline-none focus:ring-2 focus:ring-ring"
      >
        Skip to content
      </a>
      <aside className="border-b bg-card lg:sticky lg:top-0 lg:h-screen lg:self-start lg:overflow-y-auto lg:border-b-0 lg:border-r">
        <div
          className={cn(
            "flex h-16 items-center gap-2 px-3",
            sidebarOpen
              ? "justify-between lg:border-b lg:px-4"
              : "justify-between lg:h-auto lg:flex-col lg:justify-center lg:gap-3 lg:border-b lg:px-2 lg:py-3"
          )}
        >
          {sidebarOpen ? (
            <Link
              href="/"
              className="font-display text-lg font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              PersonalHub
            </Link>
          ) : (
            <Link
              href="/"
              className="hidden font-display text-lg font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:block"
              aria-label="PersonalHub"
            >
              PH
            </Link>
          )}
          <div
            className={cn(
              "flex items-center gap-1",
              sidebarOpen ? "" : "lg:flex-col"
            )}
          >
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={sidebarOpen ? "Hide sidebar" : "Show sidebar"}
              aria-expanded={sidebarOpen}
              title={sidebarOpen ? "Hide sidebar" : "Show sidebar"}
              onClick={toggleSidebar}
              className="hidden shrink-0 lg:inline-flex"
            >
              {sidebarOpen ? (
                <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
              ) : (
                <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
              )}
            </Button>
            <PaletteTrigger variant="icon" className="lg:hidden" />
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
        <div className="hidden px-3 pt-3 lg:block">
          <PaletteTrigger variant={sidebarOpen ? "row" : "icon"} />
        </div>
        <nav aria-label="Modules" className="hidden p-3 lg:block lg:space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = isActiveRoute(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                aria-label={sidebarOpen ? undefined : item.label}
                title={sidebarOpen ? undefined : item.label}
                className={cn(
                  "flex min-w-fit items-center rounded-md px-3 py-2 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  active
                    ? "bg-accent text-accent-foreground"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                  sidebarOpen ? "gap-2" : "justify-center px-2"
                )}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                {sidebarOpen ? (
                  item.label
                ) : (
                  <span className="sr-only">{item.label}</span>
                )}
              </Link>
            );
          })}
        </nav>
      </aside>
      <main
        id="main"
        tabIndex={-1}
        className={cn(
          "mx-auto w-full px-5 py-6 pb-28 focus:outline-none lg:px-8 lg:pb-6",
          sidebarOpen ? "max-w-7xl" : "max-w-none"
        )}
      >
        {children}
      </main>
      <MobileNav />
      <CommandPalette />
    </div>
  );
}
