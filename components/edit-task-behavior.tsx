"use client";

import * as React from "react";
import { useRouter } from "next/navigation";

const formControls = new Set(["INPUT", "TEXTAREA", "SELECT"]);

/**
 * Behaviour for the contextual task editor: moves focus to its title field
 * when it opens, and closes it with Escape. Escape is ignored while focus is
 * in a form control, so a keypress never discards typed edits by accident;
 * the visible Close control is always available.
 */
export function EditTaskBehavior({
  panelId,
  closeHref
}: {
  panelId: string;
  closeHref: string;
}) {
  const router = useRouter();

  React.useEffect(() => {
    const title = document.querySelector<HTMLInputElement>(
      `#${panelId} input[name="title"]`
    );
    title?.focus();
  }, [panelId]);

  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      // Another open dialog, such as the command palette, owns Escape.
      if (document.querySelector("dialog[open]")) return;
      const active = document.activeElement;
      if (active && formControls.has(active.tagName)) return;
      router.push(closeHref);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [closeHref, router]);

  return null;
}
