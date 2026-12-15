"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { applyTaskFilterPersistence } from "@/features/tasks/filters";
import { browserStorage } from "@/lib/browser-storage";

// Survives client-side navigation, so a Reset that could not clear storage
// still sticks until the page is reloaded.
const memory = { suppressRestore: false };

/**
 * Remembers the last-used task filters in this browser and restores them when
 * the list is opened without any filter params (sidebar link, new tab,
 * returning from another page). The URL stays the source of truth: this only
 * saves what the URL says, or rewrites a bare /tasks URL to the saved one.
 */
export function TaskFilterPersistence({
  query,
  explicit,
  reset,
  edit,
  create,
  due
}: {
  /** Canonical filter query from the server for the current URL. */
  query: string;
  /** Whether the URL named any filter key, even with an empty value. */
  explicit: boolean;
  /** Whether the URL asked to clear saved filters. */
  reset: boolean;
  edit?: string;
  create?: boolean;
  /** Valid YYYY-MM-DD from the calendar's add-task link; kept through a restore. */
  due?: string;
}) {
  const router = useRouter();
  useEffect(() => {
    applyTaskFilterPersistence(
      {
        query,
        explicit,
        reset,
        edit,
        create,
        due,
        hash: window.location.hash
      },
      browserStorage(),
      (href) => router.replace(href, { scroll: false }),
      memory
    );
  }, [query, explicit, reset, edit, create, due, router]);
  return null;
}
