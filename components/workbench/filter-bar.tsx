import Link from "next/link";
import { Button } from "@/components/ui/button";

/** Compact control sizing shared by Workbench filter bars. */
export const filterControl = "sm:w-auto sm:min-w-[8rem] sm:max-w-[12rem]";

/**
 * One-row filter bar for Workbench lists. It is a plain GET form, so every
 * query parameter keeps working and the URL stays the source of truth. The
 * current inspector selection is carried in a hidden field so applying a
 * filter does not close the inspector.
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
  return (
    <form
      action={action}
      role="search"
      aria-label={label}
      className="mb-4 flex flex-wrap items-center gap-2"
    >
      {selection ? <input type="hidden" name="edit" value={selection} /> : null}
      {children}
      <Button type="submit" variant="secondary" className="w-full sm:w-auto">
        Apply
      </Button>
      {activeCount > 0 && (
        <Button asChild variant="ghost" className="w-full sm:w-auto">
          <Link href={resetHref}>Clear {activeCount}</Link>
        </Button>
      )}
      {extra ? (
        <div className="w-full sm:ml-auto sm:w-auto">{extra}</div>
      ) : null}
    </form>
  );
}
