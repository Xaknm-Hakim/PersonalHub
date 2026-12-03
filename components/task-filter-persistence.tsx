"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import {
  planTaskFilterPersistence,
  taskFilterStorageKey
} from "@/features/tasks/filters";

function storage() {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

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
  edit
}: {
  /** Canonical filter query from the server for the current URL. */
  query: string;
  /** Whether the URL named any filter key, even with an empty value. */
  explicit: boolean;
  /** Whether the URL asked to clear saved filters. */
  reset: boolean;
  edit?: string;
}) {
  const router = useRouter();
  useEffect(() => {
    const store = storage();
    try {
      const plan = planTaskFilterPersistence({
        query,
        explicit,
        reset,
        edit,
        stored: store?.getItem(taskFilterStorageKey)
      });
      if (plan.storage === "set") store?.setItem(taskFilterStorageKey, query);
      if (plan.storage === "remove") store?.removeItem(taskFilterStorageKey);
      if (plan.replace) router.replace(plan.replace, { scroll: false });
    } catch {
      // Storage can be blocked or full; filters still work from the URL.
    }
  }, [query, explicit, reset, edit, router]);
  return null;
}
