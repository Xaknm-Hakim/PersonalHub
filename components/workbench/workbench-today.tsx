import Link from "next/link";
import { QuickCapture } from "@/components/quick-capture";
import { WorkbenchUndoProvider } from "@/components/workbench/undo-toast";
import { ListSection } from "@/components/list-section";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import {
  WorkbenchSection,
  type WorkbenchRowData
} from "@/components/workbench/workbench-row";
import {
  dashboardData,
  STALE_PROJECT_AGE_DAYS
} from "@/features/dashboard/service";
import { todayTaskRows } from "@/features/planning/inbox-query";
import {
  buildTodaySections,
  type TodayRow
} from "@/features/planning/today-sections";
import { formatDate, priorityClass, statusLabel } from "@/lib/utils";

const label = { task: "Task", assignment: "Assignment", project: "Project" };
const toRow = (r: TodayRow, overdue = false): WorkbenchRowData => ({
  id: r.id,
  title: r.title,
  priority: r.priority,
  href: r.href,
  planned: r.planned,
  deadline: r.deadline,
  kind: label[r.entity],
  completableTask: r.completableTask,
  completableAssignment: r.completableAssignment,
  overdue
});

/** The v5 Workbench Today workspace. Rendered only when the Workbench flag is on. */
export async function WorkbenchToday() {
  const dashboard = await dashboardData();
  const todayRows = await todayTaskRows(dashboard.todayDate);
  const s = buildTodaySections({
    todayRows,
    today: dashboard.today,
    overdue: dashboard.overdue,
    comingSoon: dashboard.comingSoon
  });
  return (
    <WorkbenchUndoProvider>
      <>
        <PageHeader
          title="Today"
          description={`${formatDate(dashboard.todayDate)}. Planned work, deadlines and what needs attention.`}
        />
        <section className="mb-6" aria-label="Quick capture">
          <QuickCapture />
        </section>
        <div className="grid gap-6 lg:grid-cols-2">
          <WorkbenchSection
            id="today-planned"
            title="Planned work"
            hint="Tasks you plan to work on today (start date)."
            empty="Nothing planned for today."
            rows={s.planned.map((r) => toRow(r))}
          />
          <WorkbenchSection
            id="today-due"
            title="Due today"
            hint="Deadlines that fall today."
            empty="Nothing due today."
            rows={s.due.map((r) => toRow(r))}
          />
          <WorkbenchSection
            id="today-overdue"
            title="Overdue"
            note="Planning an overdue task for a later day needs its deadline reviewed first."
            empty="Nothing overdue."
            rows={s.overdue.map((r) => toRow(r, true))}
          />
          <WorkbenchSection
            id="today-assignments"
            title="Assignments"
            hint="Due today or overdue."
            empty="No assignments due or overdue."
            rows={s.assignments.map((r) =>
              toRow(r, r.deadline! < dashboard.todayDate)
            )}
          />
          <WorkbenchSection
            id="today-upcoming"
            title="Upcoming"
            hint="The next seven days."
            empty="No open dates in the next seven days."
            rows={s.upcoming.map((r) => toRow(r))}
          />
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
                href={`/notes?edit=${n.id}`}
                className="block px-3 py-2 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <p className="truncate text-sm font-medium">{n.title}</p>
                <p className="line-clamp-1 text-xs text-muted-foreground">
                  {n.body}
                </p>
              </Link>
            ))}
          </ListSection>
        </div>
        <p className="mt-6 text-xs text-muted-foreground">
          Stale means no update for {STALE_PROJECT_AGE_DAYS} days; paused
          projects are always shown.
        </p>
      </>
    </WorkbenchUndoProvider>
  );
}

function ProjectLine({
  project,
  detail
}: {
  project: { id: string; title: string; status: string; priority: string };
  detail: string;
}) {
  return (
    <Link
      href={`/projects?edit=${project.id}`}
      className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <div className="min-w-0">
        <p className="truncate text-sm font-medium">{project.title}</p>
        <p className="truncate text-xs text-muted-foreground">{detail}</p>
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
