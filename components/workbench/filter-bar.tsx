"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { FormEvent } from "react";
import { Button } from "@/components/ui/button";

/** Compact control sizing shared by Workbench filter bars. */
export const filterControl = "sm:w-auto sm:min-w-[8rem] sm:max-w-[12rem]";

/**
 * One-row filter bar for Workbench lists. Applying it navigates on the client,
 * not with a full page load, so the Workbench shell and its browser-session
 * undo state survive. The URL stays the source of truth: every field is
 * written to the query string exactly as a GET form would send it. The current
 * inspector selection is carried in a hidden field, so applying a filter does
 * not close the inspector.
 */
export function FilterBar({
  action,
  label,
  selection,
  resetHref,
  activeCount,
  extra,
  children
}: {
  action: string;
  label: string;
  /** Current `?edit=` id, kept when the form is submitted. */
  selection?: string;
  resetHref: string;
  activeCount: number;
  /** Trailing action such as a New link, pushed to the end of the row. */
  extra?: React.ReactNode;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const params = new URLSearchParams();
    for (const [name, value] of new FormData(event.currentTarget)) {
      if (typeof value === "string") params.append(name, value);
    }
    const query = params.toString();
    router.push(query ? `${action}?${query}` : action);
  };
  return (
    <form
      action={action}
      onSubmit={submit}
      role="search"
      aria-label={label}
      className="mb-4 flex flex-wrap items-center gap-2 sm:[&_input]:w-56 sm:[&_select]:w-auto sm:[&_select]:min-w-[8rem] sm:[&_select]:max-w-[12rem]"
    >
      {selection ? <input type="hidden" name="edit" value={selection} /> : null}
      {children}
      <Button type="submit" variant="secondary" className="shrink-0">
        Apply
      </Button>
      {activeCount > 0 && (
        <Button asChild variant="ghost" className="shrink-0">
          <Link href={resetHref}>Clear {activeCount}</Link>
        </Button>
      )}
      {extra ? (
        <div className="w-full sm:ml-auto sm:w-auto">{extra}</div>
      ) : null}
    </form>
  );
}
