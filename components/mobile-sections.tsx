"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

/** Dispatched by the mobile bar to open a section by id. */
export const openSectionEvent = "personalhub:open-section";

type Ctx = { active: string | null; setActive: (id: string | null) => void };
const SectionsContext = React.createContext<Ctx>({
  active: null,
  setActive: () => {}
});

/**
 * Shares which mobile section is open between the toolbar and the panels,
 * which can sit in different parts of the page. Below sm only one section is
 * open at a time; from sm up every panel is shown and the toolbar is hidden.
 */
export function MobileSectionsProvider({
  children,
  openOnHash
}: {
  children: React.ReactNode;
  /** Opens the section whose id matches when the page loads with this hash. */
  openOnHash?: { hash: string; id: string };
}) {
  const [active, setActive] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (openOnHash && window.location.hash === openOnHash.hash)
      setActive(openOnHash.id);
    const onOpen = (event: Event) => {
      setActive((event as CustomEvent<string>).detail);
    };
    window.addEventListener(openSectionEvent, onOpen);
    return () => window.removeEventListener(openSectionEvent, onOpen);
  }, [openOnHash]);

  const value = React.useMemo(() => ({ active, setActive }), [active]);
  return (
    <SectionsContext.Provider value={value}>
      {children}
    </SectionsContext.Provider>
  );
}

/** Mobile-only row of section buttons. */
export function MobileToolbar({
  items
}: {
  items: Array<{ id: string; label: string; count?: number }>;
}) {
  const { active, setActive } = React.useContext(SectionsContext);
  return (
    <div className="mb-3 grid grid-cols-2 gap-2 sm:hidden">
      {items.map((item) => {
        const open = active === item.id;
        return (
          <button
            key={item.id}
            type="button"
            aria-expanded={open}
            aria-controls={`${item.id}-panel`}
            onClick={() => setActive(open ? null : item.id)}
            className={cn(
              "flex min-h-11 items-center justify-between gap-2 rounded-xl border px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              open ? "bg-accent text-accent-foreground" : "bg-card"
            )}
          >
            <span>{item.label}</span>
            {item.count ? (
              <span className="rounded-md bg-background px-1.5 text-xs">
                {item.count}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/** A section body: shown from sm up, and below sm only while it is active. */
export function MobilePanel({
  id,
  label,
  focusId,
  children,
  className
}: {
  id: string;
  label: string;
  focusId?: string;
  children: React.ReactNode;
  className?: string;
}) {
  const { active } = React.useContext(SectionsContext);
  const open = active === id;

  React.useEffect(() => {
    if (!open || !focusId) return;
    requestAnimationFrame(() => document.getElementById(focusId)?.focus());
  }, [open, focusId]);

  return (
    <div
      id={`${id}-panel`}
      role="region"
      aria-label={label}
      className={cn(open ? "block" : "hidden", "sm:block", className)}
    >
      {children}
    </div>
  );
}
