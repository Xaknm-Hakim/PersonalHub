import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { CompleteTaskButton } from "@/components/workbench/complete-task-button";
import { WorkbenchUndoProvider } from "@/components/workbench/undo-toast";
import { isClosed } from "@/lib/domain/status";
import {
  formatDate,
  isBeforeToday,
  priorityClass,
  statusLabel
} from "@/lib/utils";

export type WorkbenchTaskListItem = {
  id: string;
  title: string;
  status: string;
  priority: string;
  startDate: Date | null;
  dueDate: Date | null;
  project: { title: string } | null;
  tags: { id: string; name: string }[];
};

/**
 * Compact Workbench list for /tasks. Rendered only when the Workbench flag is
 * on. The title links to ?edit=, which is also the inspector deep link.
 */
export function WorkbenchTaskList({
  tasks,
  editingId,
  hrefFor
}: {
  tasks: WorkbenchTaskListItem[];
  editingId?: string;
  hrefFor: (id: string) => string;
}) {
  return (
    <WorkbenchUndoProvider>
      <ul aria-label="Tasks" className="divide-y rounded-xl border bg-card">
        {tasks.map((t) => {
          const overdue =
            !isClosed("task", t.status) && isBeforeToday(t.dueDate);
          const selected = editingId === t.id;
          const meta = [
            t.startDate ? `Planned ${formatDate(t.startDate)}` : null,
            t.dueDate ? `Deadline ${formatDate(t.dueDate)}` : null,
            t.project?.title ?? null
          ].filter(Boolean);
          return (
            <li
              key={t.id}
              className={`flex items-center gap-2 px-3 py-2 ${selected ? "bg-accent/60" : ""} ${overdue ? "border-l-2 border-l-destructive" : ""}`}
            >
              <div className="min-w-0 flex-1">
                <Link
                  href={hrefFor(t.id)}
                  aria-current={selected ? "true" : undefined}
                  className="block truncate rounded text-sm font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {t.title}
                </Link>
                {meta.length > 0 && (
                  <p className="truncate text-xs text-muted-foreground">
                    {meta.join(" · ")}
                  </p>
                )}
                {t.tags.length > 0 && (
                  <p className="truncate text-xs text-muted-foreground">
                    {t.tags.map((x) => `#${x.name}`).join(" ")}
                  </p>
                )}
              </div>
              {t.status !== "todo" && <Badge>{statusLabel(t.status)}</Badge>}
              {t.priority !== "medium" && (
                <Badge className={priorityClass(t.priority)}>
                  {t.priority}
                </Badge>
              )}
              {overdue && (
                <Badge className="border-destructive text-destructive">
                  Overdue
                </Badge>
              )}
              {t.status !== "done" && (
                <CompleteTaskButton id={t.id} title={t.title} />
              )}
            </li>
          );
        })}
      </ul>
    </WorkbenchUndoProvider>
  );
}
