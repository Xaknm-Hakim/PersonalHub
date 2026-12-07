import Link from "next/link";
import {
  completeAssignmentAction,
  deleteAssignmentAction
} from "@/features/assignments/actions";
import { DeleteControl } from "@/components/delete-control";
import { MutationForm } from "@/components/mutation-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { isClosed } from "@/lib/domain/status";
import {
  formatDate,
  isBeforeToday,
  priorityClass,
  statusLabel
} from "@/lib/utils";

export type WorkbenchAssignmentListItem = {
  id: string;
  courseCode: string;
  title: string;
  type: string;
  status: string;
  priority: string;
  deadline: Date | null;
};

/** Compact Workbench list for /assignments. Rendered only when the flag is on. */
export function WorkbenchAssignmentList({
  assignments,
  editingId
}: {
  assignments: WorkbenchAssignmentListItem[];
  editingId?: string;
}) {
  return (
    <ul aria-label="Assignments" className="divide-y rounded-xl border bg-card">
      {assignments.map((a) => {
        const closed = isClosed("assignment", a.status);
        const overdue = !closed && isBeforeToday(a.deadline);
        const selected = editingId === a.id;
        const meta = [
          statusLabel(a.type),
          statusLabel(a.status),
          `Deadline ${formatDate(a.deadline)}`
        ];
        return (
          <li
            key={a.id}
            className={`flex flex-wrap items-center gap-2 px-3 py-2 ${selected ? "bg-accent/60" : ""} ${overdue ? "border-l-2 border-l-destructive" : ""}`}
          >
            <div className="min-w-0 flex-1 basis-56">
              <Link
                href={`/assignments?edit=${a.id}#editor`}
                aria-current={selected ? "true" : undefined}
                className="block break-words rounded text-sm font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="text-muted-foreground">{a.courseCode}</span>{" "}
                {a.title}
              </Link>
              <p className="break-words text-xs text-muted-foreground">
                {meta.join(" · ")}
              </p>
            </div>
            {a.priority !== "medium" && (
              <Badge className={`shrink-0 ${priorityClass(a.priority)}`}>
                {a.priority}
              </Badge>
            )}
            {overdue && (
              <Badge className="border-destructive text-destructive">
                Overdue
              </Badge>
            )}
            {!closed && (
              <MutationForm
                action={completeAssignmentAction}
                className="shrink-0"
              >
                <input type="hidden" name="id" value={a.id} />
                <Button
                  type="submit"
                  size="sm"
                  variant="outline"
                  className="min-h-11 md:min-h-9"
                  aria-label={`Complete ${a.title}`}
                >
                  Complete
                </Button>
              </MutationForm>
            )}
            <DeleteControl action={deleteAssignmentAction} id={a.id} />
          </li>
        );
      })}
    </ul>
  );
}
