import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * A titled list of rows inside one bordered surface. Rows share the container
 * instead of each carrying a card, which keeps dense lists scannable.
 */
export function ListSection({
  title,
  id,
  hasItems,
  empty,
  children,
  className
}: {
  title: string;
  id: string;
  hasItems: boolean;
  empty: string;
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <section aria-labelledby={id} className={cn("min-w-0", className)}>
      <h2 id={id} className="mb-2 font-display text-lg font-medium">
        {title}
      </h2>
      {hasItems ? (
        <div className="divide-y rounded-xl border bg-card">{children}</div>
      ) : (
        <p className="rounded-xl border border-dashed bg-muted/30 px-4 py-5 text-sm text-muted-foreground">
          {empty}
        </p>
      )}
    </section>
  );
}
