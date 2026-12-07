import Link from "next/link";
import type * as React from "react";
import { QuickCapture } from "@/components/quick-capture";
import { Badge } from "@/components/ui/badge";
import { ListSection } from "@/components/list-section";
import { PageHeader } from "@/components/page-header";
import {
  dashboardData,
  STALE_PROJECT_AGE_DAYS
} from "@/features/dashboard/service";
import { WorkbenchToday } from "@/components/workbench/workbench-today";
import { workbenchEnabled } from "@/lib/workbench";
import { formatDate, priorityClass, statusLabel } from "@/lib/utils";

export const dynamic = "force-dynamic";

export default async function DashboardPage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (workbenchEnabled()) return <WorkbenchToday params={await searchParams} />;
  const dashboard = await dashboardData();
  return (
    <>
      <PageHeader
        title="Dashboard"
        description="A calm, actionable view of what needs your attention."
      />
      <section className="mb-8">
        <QuickCapture />
      </section>
      <div className="grid gap-8 xl:grid-cols-2">
        <PlanningSection
          id="dash-today"
          title="Today"
          empty="Nothing dated for today."
          items={dashboard.today}
        />
        <PlanningSection
          id="dash-overdue"
          title="Overdue"
          empty="Nothing overdue."
          items={dashboard.overdue}
          overdue
        />
        <PlanningSection
          id="dash-coming"
          title="Coming soon"
          empty="No open dates in the next seven days."
          items={dashboard.comingSoon}
        />
        <ListSection
          id="dash-completed"
          title="Recent completions"
          hasItems={dashboard.recentCompleted.length > 0}
          empty="Completed items appear here only when they have a recorded completion timestamp."
        >
          {dashboard.recentCompleted.map((entry) => (
            <RowLink
              key={`${entry.entity}-${entry.id}`}
              href={entry.href}
              title={entry.title}
              detail={`${entry.entity} · completed ${formatDate(entry.completedAt)}`}
            />
          ))}
        </ListSection>
        <ListSection
          id="dash-next-step"
          title="Projects needing a next step"
          hasItems={dashboard.projectsNeedingSteps.length > 0}
          empty="Every open project either has a next action or linked open task."
        >
          {dashboard.projectsNeedingSteps.map((project) => (
            <ProjectRow
              key={project.id}
              project={project}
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
          {dashboard.staleOrPausedProjects.map((project) => (
            <ProjectRow
              key={project.id}
              project={project}
              detail={`Updated ${formatDate(project.updatedAt)}`}
            />
          ))}
        </ListSection>
        <ListSection
          id="dash-notes"
          title="Recent notes"
          hasItems={dashboard.recentNotes.length > 0}
          empty="No notes yet."
        >
          {dashboard.recentNotes.map((note) => (
            <RowLink
              key={note.id}
              href={`/notes?edit=${note.id}`}
              title={note.title}
              detail={note.body}
              clamp
            />
          ))}
        </ListSection>
      </div>
      <p className="mt-6 text-xs text-muted-foreground">
        Stale means no update for {STALE_PROJECT_AGE_DAYS} days; paused projects
        are always shown.
      </p>
    </>
  );
}

function PlanningSection({
  id,
  title,
  empty,
  items,
  overdue = false
}: {
  id: string;
  title: string;
  empty: string;
  items: Awaited<ReturnType<typeof dashboardData>>["today"];
  overdue?: boolean;
}) {
  return (
    <ListSection
      id={id}
      title={title}
      hasItems={items.length > 0}
      empty={empty}
    >
      {items.map((entry) => (
        <RowLink
          key={`${entry.entity}-${entry.id}`}
          href={entry.href}
          title={entry.title}
          detail={`${entry.group} · ${
            entry.event === "deadline"
              ? "Deadline"
              : entry.event === "target"
                ? "Target"
                : "Due"
          } ${formatDate(entry.date)}`}
          tone={overdue ? "overdue" : undefined}
          badges={
            <>
              <Badge>{statusLabel(entry.status)}</Badge>
              <Badge className={priorityClass(entry.priority)}>
                {entry.priority}
              </Badge>
            </>
          }
        />
      ))}
    </ListSection>
  );
}

function RowLink({
  href,
  title,
  detail,
  badges,
  tone,
  clamp = false
}: {
  href: string;
  title: string;
  detail: string;
  badges?: React.ReactNode;
  tone?: "overdue";
  clamp?: boolean;
}) {
  return (
    <Link
      href={href}
      className={`flex items-start justify-between gap-3 px-4 py-3 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${tone === "overdue" ? "border-l-2 border-l-destructive" : ""}`}
    >
      <div className="min-w-0">
        <p className="font-medium">{title}</p>
        <p
          className={`mt-0.5 text-sm text-muted-foreground ${clamp ? "line-clamp-2" : ""}`}
        >
          {detail}
        </p>
      </div>
      {badges ? (
        <div className="flex shrink-0 flex-wrap justify-end gap-1">
          {badges}
        </div>
      ) : null}
    </Link>
  );
}

function ProjectRow({
  project,
  detail
}: {
  project: { id: string; title: string; status: string; priority: string };
  detail: string;
}) {
  return (
    <RowLink
      href={`/projects?edit=${project.id}`}
      title={project.title}
      detail={detail}
      badges={
        <>
          <Badge>{statusLabel(project.status)}</Badge>
          <Badge className={priorityClass(project.priority)}>
            {project.priority}
          </Badge>
        </>
      }
    />
  );
}
