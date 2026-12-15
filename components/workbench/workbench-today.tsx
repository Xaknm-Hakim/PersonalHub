import Link from "next/link";
import { ListSection } from "@/components/list-section";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { InspectorLayout } from "@/components/workbench/inspector-layout";
import { ReopenTaskButton } from "@/components/workbench/reopen-task-button";
import {
  WorkbenchSection,
  type WorkbenchRowData
} from "@/components/workbench/workbench-row";
import {
  dashboardData,
  STALE_PROJECT_AGE_DAYS
} from "@/features/dashboard/service";
import {
  todayTaskRows,
  upcomingPlannedRows
} from "@/features/planning/inbox-query";
import {
  buildTodaySections,
  type TodayRow
} from "@/features/planning/today-sections";
import { formatDate, priorityClass, statusLabel } from "@/lib/utils";
import { inspectHref } from "@/lib/workbench-context";
import type { RawParams } from "@/lib/workbench-inspector";
import { MotionList } from "@/components/workbench/motion";

const label = { task: "Task", assignment: "Assignment", project: "Project" };
/** Project target and completion items carry a suffix after the project id. */
const recordId = (id: string) => id.split(":")[0];
const toRow = (
  r: TodayRow,
  open: (id: string) => string,
  overdue = false
): WorkbenchRowData => ({
  id: r.id,
  inspectId: recordId(r.id),
  title: r.title,
  priority: r.priority,
  href: open(recordId(r.id)),
  planned: r.planned,
  deadline: r.deadline,
  kind: label[r.entity],
  completableTask: r.completableTask,
  completableAssignment: r.completableAssignment,
  overdue
});

/** The v5 Workbench Today workspace. Rendered only when the Workbench flag is on. */
export async function WorkbenchToday({
  params = {}
}: {
  /** Page search parameters. `?edit=<id>` opens that item in the inspector in place. */
  params?: RawParams;
}) {
  const dashboard = await dashboardData();
  const [todayRows, upcomingPlanned] = await Promise.all([
    todayTaskRows(dashboard.todayDate),
    upcomingPlannedRows(dashboard.todayDate)
  ]);
  const s = buildTodaySections({
    todayRows,
    today: dashboard.today,
    overdue: dashboard.overdue,
    comingSoon: dashboard.comingSoon,
    upcomingPlanned
  });
  const open = (id: string) => inspectHref("/", params, id);
  return (
    <InspectorLayout base="/" params={params}>
      <PageHeader
        title="Today"
        description={`${formatDate(dashboard.todayDate)}. Planned work, deadlines and what needs attention.`}
      />
      <div className="grid gap-6 lg:grid-cols-2">
        <WorkbenchSection
          id="today-planned"
          title="Planned work"
          hint="Tasks you plan to work on today (start date)."
          empty="Nothing planned for today."
          rows={s.planned.map((r) => toRow(r, open))}
        />
        <WorkbenchSection
          id="today-due"
          title="Due today"
          hint="Deadlines that fall today."
          empty="Nothing due today."
          rows={s.due.map((r) => toRow(r, open))}
        />
        <WorkbenchSection
          id="today-overdue"
          title="Overdue"
          note="Planning an overdue task for a later day needs its deadline reviewed first."
          empty="Nothing overdue."
          rows={s.overdue.map((r) => toRow(r, open, true))}
        />
        <WorkbenchSection
          id="today-assignments"
          title="Assignments"
          hint="Due today or overdue."
          empty="No assignments due or overdue."
          rows={s.assignments.map((r) =>
            toRow(r, open, r.deadline! < dashboard.todayDate)
          )}
        />
        <WorkbenchSection
          id="today-upcoming"
          title="Upcoming"
          hint="The next seven days."
          empty="No open dates in the next seven days."
          rows={s.upcoming.map((r) => toRow(r, open))}
        />
        <section aria-labelledby="today-completed" className="min-w-0">
          <h2 id="today-completed" className="font-display text-lg font-medium">
            Recently completed
          </h2>
          <p className="mb-2 text-xs text-muted-foreground">
            The latest finished work. Reopen a task to put it back on your list.
          </p>
          {dashboard.recentCompleted.length > 0 ? (
            <MotionList className="divide-y rounded-xl border bg-card">
              {dashboard.recentCompleted.map((entry) => (
                <li
                  key={`${entry.entity}-${entry.id}`}
                  data-key={`${entry.entity}-${entry.id}`}
                  className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2"
                >
                  <div className="min-w-0 flex-1 basis-56">
                    <Link
                      href={open(entry.id)}
                      scroll={false}
                      data-inspector-link={entry.id}
                      className="flex min-h-11 items-center break-words rounded text-sm font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:block md:min-h-0"
                    >
                      {entry.title}
                    </Link>
                    <p className="break-words text-xs text-muted-foreground">
                      {entry.entity} · completed {formatDate(entry.completedAt)}
                    </p>
                  </div>
                  {entry.entity === "Task" && (
                    <ReopenTaskButton id={entry.id} title={entry.title} />
                  )}
                </li>
              ))}
            </MotionList>
          ) : (
            <p className="rounded-xl border border-dashed bg-muted/30 px-4 py-3 text-sm text-muted-foreground">
              Nothing completed yet.
            </p>
          )}
        </section>
      </div>
      <div className="mt-10 grid gap-6 border-t pt-6 lg:grid-cols-2">
        <ListSection
          id="dash-next-step"
          title="Projects needing a next step"
          hasItems={dashboard.projectsNeedingSteps.length > 0}
          empty="Every open project either has a next action or linked open task."
        >
          {dashboard.projectsNeedingSteps.map((p) => (
            <ProjectLine
              key={p.id}
              project={p}
              href={open(p.id)}
              detail="No next action or open linked task."
            />
          ))}
        </ListSection>
        <ListSection
          id="dash-stale"
          title="Stale or paused projects"
          hasItems={dashboard.staleOrPausedProjects.length > 0}
          empty="No paused or stale open projects."
        >
          {dashboard.staleOrPausedProjects.map((p) => (
            <ProjectLine
              key={p.id}
              project={p}
              href={open(p.id)}
              detail={`Updated ${formatDate(p.updatedAt)}`}
            />
          ))}
        </ListSection>
        <ListSection
          id="dash-notes"
          title="Recent notes"
          hasItems={dashboard.recentNotes.length > 0}
          empty="No notes yet."
        >
          {dashboard.recentNotes.map((n) => (
            <Link
              key={n.id}
              href={open(n.id)}
              scroll={false}
              data-inspector-link={n.id}
              className="block px-3 py-2 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <p className="break-words text-sm font-medium">{n.title}</p>
              <p className="line-clamp-1 text-xs text-muted-foreground">
                {n.body}
              </p>
            </Link>
          ))}
        </ListSection>
      </div>
      <p className="mt-6 text-xs text-muted-foreground">
        Stale means no update for {STALE_PROJECT_AGE_DAYS} days; paused projects
        are always shown.
      </p>
    </InspectorLayout>
  );
}

function ProjectLine({
  project,
  href,
  detail
}: {
  href: string;
  project: { id: string; title: string; status: string; priority: string };
  detail: string;
}) {
  return (
    <Link
      href={href}
      scroll={false}
      data-inspector-link={project.id}
      className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <div className="min-w-0">
        <p className="break-words text-sm font-medium">{project.title}</p>
        <p className="break-words text-xs text-muted-foreground">{detail}</p>
      </div>
      <div className="flex shrink-0 gap-1">
        <Badge>{statusLabel(project.status)}</Badge>
        <Badge className={priorityClass(project.priority)}>
          {project.priority}
        </Badge>
      </div>
    </Link>
  );
}
