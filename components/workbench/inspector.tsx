"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { isolate } from "@/lib/inert";
import { layerIds, layers } from "@/lib/layer-stack";
import { cn } from "@/lib/utils";

/** Matches the Tailwind `xl` breakpoint, where the inspector becomes a side panel. */
const panelQuery = "(min-width: 1280px)";

function subscribe(callback: () => void) {
  const media = window.matchMedia(panelQuery);
  media.addEventListener("change", callback);
  return () => media.removeEventListener("change", callback);
}
const isPanel = () => window.matchMedia(panelQuery).matches;
// Server and first client render use the panel layout, which has no focus trap.
const serverIsPanel = () => true;

const formControls = new Set(["INPUT", "TEXTAREA", "SELECT"]);
const focusable =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

/**
 * The Workbench contextual inspector. At the xl breakpoint it is a sticky side
 * panel next to the list; below it, an accessible modal bottom sheet. Opening,
 * switching and closing are URL navigations (`closeHref`), so the list, its
 * filters and scroll position stay in place and browser history works.
 *
 * Keyboard: focus moves to the heading on open; Escape closes unless focus is
 * in a form control (so a keypress never discards typed edits) or another
 * dialog is open; on close focus returns to the list link that opened it
 * (found by `data-inspector-link`). As a sheet, Tab stays inside it.
 */
export function Inspector({
  label,
  title,
  selectionId,
  closeHref,
  children
}: {
  /** Kind of item, for the accessible name, such as "Task". */
  label: string;
  title: string;
  /** Id of the inspected item; used to restore focus to its list link. */
  selectionId: string | null;
  closeHref: string;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const panel = React.useSyncExternalStore(subscribe, isPanel, serverIsPanel);
  const ref = React.useRef<HTMLElement>(null);
  const headingRef = React.useRef<HTMLHeadingElement>(null);
  const openerRef = React.useRef<HTMLElement | null>(null);
  const headingId = React.useId();

  // Remember what had focus before the inspector took it.
  React.useEffect(() => {
    const active = document.activeElement as HTMLElement | null;
    if (active && active !== document.body && !ref.current?.contains(active))
      openerRef.current = active;
    headingRef.current?.focus({ preventScroll: true });
    if (!panel) {
      // Keep the page behind the sheet from scrolling.
      const previous = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      return () => {
        document.body.style.overflow = previous;
      };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectionId, panel]);

  // As a sheet the inspector is a modal layer: it owns Escape while it is the
  // top layer, and the page behind it is inert so it cannot be reached.
  React.useEffect(() => {
    if (panel || !ref.current) return;
    const release = layers.push(layerIds.inspector);
    const restore = isolate(ref.current);
    return () => {
      release();
      restore();
    };
  }, [panel, selectionId]);

  // Return focus to the opener when the inspector goes away.
  React.useEffect(() => {
    const id = selectionId;
    return () => {
      // Defer so the next render (a different selection or none) is settled.
      requestAnimationFrame(() => {
        if (document.querySelector("[data-inspector-open]")) return;
        const link = id
          ? document.querySelector<HTMLElement>(
              `[data-inspector-link="${CSS.escape(id)}"]`
            )
          : null;
        const target =
          link ??
          (openerRef.current && document.contains(openerRef.current)
            ? openerRef.current
            : null);
        target?.focus({ preventScroll: true });
      });
    };
  }, [selectionId]);

  const close = React.useCallback(
    () => router.push(closeHref, { scroll: false }),
    [closeHref, router]
  );

  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      if (event.key === "Escape") {
        // Another open dialog, such as the command palette, owns Escape.
        if (document.querySelector("dialog[open]")) return;
        if (!panel && !layers.ownsEscape(layerIds.inspector)) return;
        const active = document.activeElement;
        if (
          active &&
          formControls.has(active.tagName) &&
          ref.current?.contains(active)
        )
          return;
        close();
        return;
      }
      if (event.key === "Tab" && !panel && ref.current) {
        const nodes = [
          ...ref.current.querySelectorAll<HTMLElement>(focusable)
        ].filter((node) => node.offsetParent !== null);
        if (!nodes.length) return;
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        const active = document.activeElement;
        if (!ref.current.contains(active)) {
          event.preventDefault();
          first.focus();
        } else if (
          event.shiftKey &&
          (active === first || active === headingRef.current)
        ) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && active === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [close, panel]);

  const SheetTag = (panel ? "aside" : "div") as "aside";

  return (
    <>
      {!panel && (
        <div
          aria-hidden="true"
          data-layer-exempt
          data-inspector-backdrop
          onClick={close}
          className="fixed inset-0 z-40 bg-black/40 [animation:wb-fade_var(--motion-base)_ease-out]"
        />
      )}
      {/* The phone sheet is a modal dialog, which ARIA does not allow on an aside;
          the desktop panel stays a complementary landmark. */}
      <SheetTag
        ref={ref}
        data-inspector-open
        aria-labelledby={headingId}
        {...(panel
          ? {}
          : { role: "dialog" as const, "aria-modal": true as const })}
        className={cn(
          "min-w-0 border bg-card text-card-foreground",
          panel
            ? "sticky top-4 max-h-[calc(100vh-2rem)] self-start overflow-y-auto rounded-xl [animation:wb-panel_var(--motion-enter)_ease-out]"
            : "fixed inset-x-0 bottom-0 z-50 max-h-[88vh] overflow-y-auto rounded-t-2xl border-b-0 pb-[calc(env(safe-area-inset-bottom)+7rem)] md:pb-[env(safe-area-inset-bottom)] shadow-lg [animation:wb-sheet_var(--motion-enter)_ease-out]"
        )}
      >
        <div className="sticky top-0 z-10 flex items-start gap-2 border-b bg-card px-4 py-3">
          {!panel && (
            <span
              aria-hidden="true"
              className="absolute left-1/2 top-1.5 h-1 w-10 -translate-x-1/2 rounded-full bg-muted-foreground/30"
            />
          )}
          <div className="min-w-0 flex-1 pt-1">
            <p className="text-xs font-medium uppercase text-muted-foreground">
              {label}
            </p>
            <h2
              id={headingId}
              ref={headingRef}
              tabIndex={-1}
              className="break-words font-display text-lg font-medium focus:outline-none"
            >
              {title}
            </h2>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={close}
            aria-label={`Close ${label.toLowerCase()} inspector`}
            title="Close (Escape)"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
        <div className="space-y-5 p-4">{children}</div>
      </SheetTag>
    </>
  );
}

/** A titled block inside the inspector. */
export function InspectorSection({
  title,
  children
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="min-w-0">
      <h3 className="mb-2 text-xs font-medium uppercase text-muted-foreground">
        {title}
      </h3>
      {children}
    </section>
  );
}

/** Label and value pairs for metadata; values wrap and are never truncated. */
export function InspectorFacts({
  facts
}: {
  facts: { label: string; value: React.ReactNode }[];
}) {
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
      {facts.map((fact) => (
        <React.Fragment key={fact.label}>
          <dt className="text-muted-foreground">{fact.label}</dt>
          <dd className="min-w-0 break-words">{fact.value}</dd>
        </React.Fragment>
      ))}
    </dl>
  );
}
