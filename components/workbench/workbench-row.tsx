import Link from "next/link";
import { completeAssignmentAction } from "@/features/assignments/actions";
import { MutationForm } from "@/components/mutation-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CompleteTaskButton } from "@/components/workbench/complete-task-button";
import { MotionList } from "@/components/workbench/motion";
import { formatDate, priorityClass } from "@/lib/utils";

export type WorkbenchRowData = {
  id: string;
  /** Id of the record the inspector opens, when it differs from `id`. */
  inspectId?: string;
  title: string;
  priority?: string | null;
  href: string;
  /** Planned (start) date. Labelled "Planned", never as a deadline. */
  planned?: string | null;
  /** Deadline. Labelled "Deadline". */
  deadline?: string | null;
  kind?: string;
  completableTask?: boolean;
  completableAssignment?: boolean;
  overdue?: boolean;
};

/** Compact row shared by the Today and Inbox workspaces. */
export function WorkbenchRow({ row }: { row: WorkbenchRowData }) {
  const meta = [
    row.kind,
    row.planned ? `Planned ${formatDate(row.planned)}` : null,
    row.deadline ? `Deadline ${formatDate(row.deadline)}` : null
  ].filter(Boolean);
  return (
    <li
      data-key={`${row.kind ?? ""}${row.id}`}
      className={`flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 ${row.overdue ? "border-l-2 border-l-destructive" : ""}`}
    >
      <div className="min-w-0 flex-1 basis-0 md:basis-56">
        <Link
          href={row.href}
          scroll={false}
          data-inspector-link={row.inspectId ?? row.id}
          className="flex min-h-11 items-center break-words rounded text-sm font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:block md:min-h-0"
          aria-label={`Open ${row.title}`}
        >
          {row.title}
        </Link>
        {meta.length > 0 && (
          <p className="break-words text-xs text-muted-foreground">
            {meta.join(" · ")}
          </p>
        )}
      </div>
      {row.priority && row.priority !== "medium" && (
        <Badge className={`shrink-0 ${priorityClass(row.priority)}`}>
          {row.priority}
        </Badge>
      )}
      {row.completableTask && (
        <CompleteTaskButton id={row.id} title={row.title} />
      )}
      {row.completableAssignment && (
        <MutationForm action={completeAssignmentAction} className="shrink-0">
          <input type="hidden" name="id" value={row.id} />
          <Button
            type="submit"
            size="sm"
            variant="outline"
            className="min-h-11 md:min-h-9"
            aria-label={`Complete ${row.title}`}
          >
            Complete
          </Button>
        </MutationForm>
      )}
    </li>
  );
}

export function WorkbenchSection({
  id,
  title,
  hint,
  note,
  empty,
  rows
}: {
  id: string;
  title: string;
  hint?: string;
  note?: string;
  empty: string;
  rows: WorkbenchRowData[];
}) {
  return (
    <section aria-labelledby={id} className="min-w-0">
      <h2 id={id} className="font-display text-lg font-medium">
        {title}
        {rows.length > 0 && (
          <span className="ml-2 text-sm font-normal text-muted-foreground">
            {rows.length}
          </span>
        )}
      </h2>
      {hint && <p className="mb-2 text-xs text-muted-foreground">{hint}</p>}
      {note && rows.length > 0 && (
        <p className="mb-2 text-xs text-muted-foreground">{note}</p>
      )}
      {rows.length > 0 ? (
        <MotionList className="divide-y rounded-xl border bg-card">
          {rows.map((row) => (
            <WorkbenchRow key={`${row.kind ?? ""}${row.id}`} row={row} />
          ))}
        </MotionList>
      ) : (
        <p className="rounded-xl border border-dashed bg-muted/30 px-4 py-3 text-sm text-muted-foreground">
          {empty}
        </p>
      )}
    </section>
  );
}
