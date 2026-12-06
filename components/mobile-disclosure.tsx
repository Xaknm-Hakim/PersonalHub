"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

export const openSectionEvent = "personalhub:open-section";

/**
 * Collapses its content behind a button below sm. From sm up the content is
 * always visible and the button is hidden, so desktop layout is unchanged.
 * The content is rendered on the server either way, so filter and capture
 * forms keep their URL and action contracts.
 *
 * It opens when its id is requested through the mobile bar (openSectionEvent),
 * or when the page loads with `#focusId` in the URL.
 */
export function MobileDisclosure({
  id,
  label,
  count = 0,
  focusId,
  children
}: {
  id: string;
  label: string;
  count?: number;
  focusId?: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = React.useState(false);
  const regionId = `${id}-region`;

  const focusLater = React.useCallback(() => {
    if (!focusId) return;
    requestAnimationFrame(() => document.getElementById(focusId)?.focus());
  }, [focusId]);

  React.useEffect(() => {
    if (focusId && window.location.hash === `#${focusId}`) {
      setOpen(true);
      focusLater();
    }
    const onOpen = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== id) return;
      setOpen(true);
      focusLater();
    };
    window.addEventListener(openSectionEvent, onOpen);
    return () => window.removeEventListener(openSectionEvent, onOpen);
  }, [id, focusId, focusLater]);

  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={regionId}
        onClick={() => setOpen((value) => !value)}
        className="mb-3 flex min-h-11 w-full items-center justify-between rounded-xl border bg-card px-4 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:hidden"
      >
        <span>{label}</span>
        {count > 0 ? (
          <span className="rounded-md bg-accent px-2 py-0.5 text-xs text-accent-foreground">
            {count} active
          </span>
        ) : null}
      </button>
      <div id={regionId} className={cn(open ? "block" : "hidden", "sm:block")}>
        {children}
      </div>
    </>
  );
}
