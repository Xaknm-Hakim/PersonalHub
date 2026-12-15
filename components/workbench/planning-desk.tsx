"use client";

import {
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  SlidersHorizontal
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { planAssignmentAction, planTaskAction } from "@/app/planning/actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useWorkbenchUndo } from "@/components/workbench/undo-toast";
import { cn, priorityClass, statusLabel } from "@/lib/utils";
import {
  formatDayLong,
  formatDayShort,
  shiftDayKey
} from "@/lib/workbench-context";
import {
  Collapse,
  MotionList,
  SlidingGroup
} from "@/components/workbench/motion";

export type DeskRowView = {
  id: string;
  title: string;
  status: string;
  priority: string;
  startDate: string | null;
  dueDate: string | null;
  projectTitle: string | null;
  overdue?: boolean;
  alsoDue?: boolean;
  /** Assignments are planned through the same start date; tasks are the default. */
  kind?: "task" | "assignment";
  href: string;
};

export type DeskCommitmentView = {
  key: string;
  inspectId: string;
  entity: "task" | "assignment" | "project";
  title: string;
  status: string;
  priority: string;
  date: string;
  kind: "deadline" | "target";
  overdue: boolean;
  startDate: string | null;
  href: string;
};

export type DeskStripView = {
  day: string;
  planned: number;
  due: number;
  href: string;
};

const btn = "min-h-11 min-w-11 md:min-h-9 md:min-w-0";

const commitmentLabel = (c: DeskCommitmentView) =>
  c.entity === "assignment"
    ? "Assignment deadline"
    : c.entity === "project"
      ? "Project target"
      : "Task deadline";

/**
 * The Planning Desk. Planning writes only the start date, through
 * planTaskAction, and reports every change to the shared undo toast. Moving
 * work between the backlog and the day uses ordinary buttons and a date field,
 * so the whole flow works from the keyboard and on touch screens; there is no
 * drag-and-drop to learn.
 */
export function PlanningDesk({
  day,
  today,
  prevHref,
  nextHref,
  todayHref,
  view,
  plannedViewHref,
  backlogViewHref,
  activeFilterCount,
  jumpHref,
  newTaskHref,
  strip,
  backlog,
  backlogTotal,
  backlogOffset,
  backlogShown,
  backlogPageSize,
  backlogNextHref,
  backlogPrevHref,
  planned,
  deadlines,
  plannedAssignments,
  commitments,
  overdue,
  filters
}: {
  day: string;
  today: string;
  prevHref: string;
  nextHref: string;
  todayHref: string;
  /** Phone only: which of Planned or Backlog is shown. Desktop shows both. */
  view: "planned" | "backlog";
  plannedViewHref: string;
  backlogViewHref: string;
  activeFilterCount: number;
  /** A planning URL whose date is the literal text DATE, replaced by the date control. */
  jumpHref: string;
  newTaskHref: string;
  strip: DeskStripView[];
  backlog: DeskRowView[];
  backlogTotal: number;
  backlogOffset: number;
  backlogShown: number;
  backlogPageSize: number;
  /** Links to the neighbouring pages of the backlog, when there are any. */
  backlogNextHref?: string;
  backlogPrevHref?: string;
  planned: DeskRowView[];
  deadlines: DeskRowView[];
  plannedAssignments: DeskRowView[];
  commitments: DeskCommitmentView[];
  overdue: DeskCommitmentView[];
  filters: React.ReactNode;
}) {
  const undo = useWorkbenchUndo();
  const [pendingId, setPendingId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [, startTransition] = React.useTransition();
  const router = useRouter();
  const [filtersOpen, setFiltersOpen] = React.useState(activeFilterCount > 0);
  const backlogOverdue = backlog.filter((r) => r.overdue).length;
  const overdueCount = overdue.length + backlogOverdue;
  const plannedRows = [...planned, ...plannedAssignments];
  const assignmentRows: DeskRowView[] = commitments
    .filter((c) => c.entity === "assignment")
    .map((c) => ({
      id: c.inspectId,
      title: c.title,
      status: c.status,
      priority: c.priority,
      startDate: c.startDate,
      dueDate: c.date,
      projectTitle: null,
      kind: "assignment",
      href: c.href
    }));
  const otherCommitments = commitments.filter((c) => c.entity !== "assignment");
  const plannedHeading = React.useRef<HTMLHeadingElement>(null);
  const backlogHeading = React.useRef<HTMLHeadingElement>(null);

  const move = (row: DeskRowView, startDate: string | null) => {
    setError(null);
    setNotice(null);
    const ticket = undo.begin();
    const form = new FormData();
    form.set("id", row.id);
    form.set("startDate", startDate ?? "");
    setPendingId(row.id);
    startTransition(async () => {
      const result =
        row.kind === "assignment"
          ? await planAssignmentAction(form)
          : await planTaskAction(form);
      setPendingId(null);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      // Assignments have no undo record, so the toast only confirms the change.
      if (result.undo || row.kind === "assignment")
        undo.report(ticket, {
          title: result.title,
          record: result.undo,
          verb: result.verb
        });
      else setNotice(`${result.verb} "${result.title}".`);
      // The moved row leaves its list, so keep keyboard focus in the list it joined.
      // On a phone only one of the two lists is shown; focus whichever is visible.
      const wanted = startDate ? plannedHeading : backlogHeading;
      const other = startDate ? backlogHeading : plannedHeading;
      const target =
        wanted.current && wanted.current.offsetParent !== null
          ? wanted.current
          : other.current;
      target?.focus({ preventScroll: true });
    });
  };

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-x-3 gap-y-2 md:mb-4">
        <div className="min-w-0 max-md:sr-only">
          <h1 className="font-display text-2xl font-medium">Plan</h1>
          <p className="mt-1 break-words text-sm text-muted-foreground">
            <span className="font-medium text-foreground">
              {formatDayLong(day)}
            </span>
            {day === today ? " (today)" : ""}
          </p>
        </div>
        <div className="flex w-full flex-wrap items-center gap-1 md:w-auto md:gap-2">
          <Button asChild variant="outline" className={btn}>
            <Link href={prevHref} scroll={false} aria-label="Previous day">
              <ChevronLeft className="h-4 w-4 md:hidden" aria-hidden="true" />
              <span className="max-md:hidden">Previous</span>
            </Link>
          </Button>
          <p
            className="min-w-0 flex-1 basis-0 truncate text-center font-display text-lg font-medium md:hidden"
            aria-hidden="true"
          >
            {formatDayShort(day)}
            {day === today ? " · today" : ""}
          </p>
          <Button asChild variant="secondary" className={btn}>
            <Link href={todayHref} scroll={false}>
              Today
            </Link>
          </Button>
          <Button asChild variant="outline" className={btn}>
            <Link href={nextHref} scroll={false} aria-label="Next day">
              <ChevronRight className="h-4 w-4 md:hidden" aria-hidden="true" />
              <span className="max-md:hidden">Next</span>
            </Link>
          </Button>
          <div
            className={cn("max-md:w-full md:block", !filtersOpen && "hidden")}
          >
            <DateJump day={day} jumpHref={jumpHref} />
          </div>
        </div>
      </div>

      <nav
        aria-label="Days of this week"
        className="mb-4 grid grid-cols-7 gap-1 sm:gap-2"
      >
        {strip.map((s) => (
          <Link
            key={s.day}
            href={s.href}
            scroll={false}
            aria-current={s.day === day ? "date" : undefined}
            aria-label={`${formatDayShort(s.day)}: ${s.planned} planned, ${s.due} due`}
            className={cn(
              "flex min-h-14 min-w-0 flex-col items-center justify-start rounded-lg border px-1 py-1.5 text-center text-xs hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              s.day === day && "border-primary bg-accent/60",
              s.day === today && s.day !== day && "border-primary/50"
            )}
          >
            <span className="font-medium">
              {formatDayShort(s.day).split(" ")[0]}
            </span>
            <span className="text-sm font-semibold">
              {Number(s.day.slice(8))}
            </span>
            <span
              className={cn(
                "text-sky-700 dark:text-sky-300",
                s.planned === 0 && "invisible"
              )}
              aria-hidden="true"
            >
              {s.planned} plan
            </span>
            <span
              className={cn(
                "text-amber-800 dark:text-amber-300",
                s.due === 0 && "invisible"
              )}
              aria-hidden="true"
            >
              {s.due} due
            </span>
          </Link>
        ))}
      </nav>

      <div className="mb-3 flex items-center gap-2 md:hidden">
        <SlidingGroup
          role="group"
          aria-label="Planning view"
          className="flex min-w-0 flex-1 overflow-hidden rounded-lg border bg-card"
        >
          {(
            [
              ["planned", "Planned", plannedRows.length, plannedViewHref],
              ["backlog", "Backlog", backlogTotal, backlogViewHref]
            ] as const
          ).map(([id, label, n, href]) => (
            <button
              key={id}
              type="button"
              aria-pressed={view === id}
              onClick={() => router.push(href, { scroll: false })}
              className={cn(
                "min-h-11 min-w-0 flex-1 px-2 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                view === id
                  ? "bg-primary text-primary-foreground"
                  : "bg-card hover:bg-muted"
              )}
            >
              {label}
              <span className="ml-1 font-normal opacity-80">{n}</span>
            </button>
          ))}
        </SlidingGroup>
        <Button
          type="button"
          variant="outline"
          className="min-h-11 shrink-0"
          aria-expanded={filtersOpen}
          aria-controls="plan-filters"
          onClick={() => setFiltersOpen((open) => !open)}
        >
          <SlidersHorizontal className="mr-1.5 h-4 w-4" aria-hidden="true" />
          Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}
        </Button>
      </div>
      {overdueCount > 0 && (
        <Link
          href={
            overdue.length > 0
              ? `${plannedViewHref}#plan-overdue`
              : backlogViewHref
          }
          scroll={false}
          className="mb-3 flex min-h-11 items-center gap-2 rounded-lg border border-l-4 border-destructive bg-card px-3 text-sm font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:hidden"
        >
          <span>{overdueCount} overdue</span>
          <span className="font-normal text-muted-foreground">
            {[
              overdue.length > 0 ? `${overdue.length} in Planned` : null,
              backlogOverdue > 0 ? `${backlogOverdue} in Backlog` : null
            ]
              .filter(Boolean)
              .join(", ")}
          </span>
        </Link>
      )}
      <div id="plan-filters" className={cn(!filtersOpen && "max-md:hidden")}>
        {filters}
      </div>

      <div role="status" aria-live="polite" className="sr-only">
        {notice}
      </div>
      {error && (
        <div
          role="alert"
          className="mb-4 flex flex-wrap items-start gap-3 rounded-xl border border-destructive bg-card px-4 py-3 text-sm"
        >
          <p className="min-w-0 flex-1 basis-56 break-words text-destructive">
            {error}
          </p>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className={btn}
            onClick={() => setError(null)}
          >
            Dismiss
          </Button>
        </div>
      )}
      {notice && (
        <p className="mb-4 rounded-xl border bg-card px-4 py-3 text-sm">
          {notice}
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div
          className={cn(
            "min-w-0 space-y-6",
            view === "backlog" && "max-md:hidden"
          )}
        >
          <section aria-labelledby="plan-planned" className="min-w-0">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2
                id="plan-planned"
                ref={plannedHeading}
                tabIndex={-1}
                className="font-display text-lg font-medium focus:outline-none"
              >
                Planned for {formatDayShort(day)}
                <Count n={plannedRows.length} />
              </h2>
              <Link
                href={newTaskHref}
                scroll={false}
                className="inline-flex min-h-11 items-center rounded-md px-2 text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:min-h-9"
              >
                New task for this day
              </Link>
            </div>
            <p className="mb-2 text-xs text-muted-foreground max-md:sr-only">
              Work you plan to start on this day (start date). Planning never
              changes a deadline.
            </p>
            {plannedRows.length === 0 ? (
              <Empty>
                Nothing planned for this day. Use Plan on a backlog task.
              </Empty>
            ) : (
              <MotionList className="divide-y rounded-xl border bg-card">
                {plannedRows.map((row) => (
                  <DeskRow
                    key={row.id}
                    row={row}
                    day={day}
                    pending={pendingId === row.id}
                    onMove={move}
                    mode="planned"
                  />
                ))}
              </MotionList>
            )}
          </section>

          <section aria-labelledby="plan-deadlines" className="min-w-0">
            <h2
              id="plan-deadlines"
              className="font-display text-lg font-medium"
            >
              Deadlines and commitments
              <Count n={deadlines.length + commitments.length} />
            </h2>
            <p className="mb-2 text-xs text-muted-foreground max-md:sr-only">
              A task planned and due on this day is listed once, under Planned.
            </p>
            {deadlines.length + commitments.length === 0 ? (
              <Empty>No deadlines or commitments on this day.</Empty>
            ) : (
              <MotionList className="divide-y rounded-xl border bg-card">
                {deadlines.map((row) => (
                  <ReadOnlyRow
                    key={`task-${row.id}`}
                    title={row.title}
                    href={row.href}
                    id={row.id}
                    label="Task deadline"
                    meta={
                      row.startDate
                        ? `Planned ${formatDayShort(row.startDate)}`
                        : "Not planned yet"
                    }
                    priority={row.priority}
                  />
                ))}
                {assignmentRows.map((row) => (
                  <DeskRow
                    key={`assignment-${row.id}`}
                    row={row}
                    day={day}
                    pending={pendingId === row.id}
                    onMove={move}
                    mode="backlog"
                  />
                ))}
                {otherCommitments.map((c) => (
                  <ReadOnlyRow
                    key={c.key}
                    title={c.title}
                    href={c.href}
                    id={c.inspectId}
                    label={commitmentLabel(c)}
                    meta={statusLabel(c.status)}
                    priority={c.priority}
                  />
                ))}
              </MotionList>
            )}
          </section>

          {overdue.length > 0 && (
            <section
              id="plan-overdue-section"
              aria-labelledby="plan-overdue"
              className="min-w-0 scroll-mt-4"
            >
              <h2
                id="plan-overdue"
                className="font-display text-lg font-medium"
              >
                Overdue
                <Count n={overdue.length} />
              </h2>
              <p className="mb-2 text-xs text-muted-foreground max-md:sr-only">
                Past their deadline and not shown in the backlog. Open one to
                review its dates.
              </p>
              <MotionList className="divide-y rounded-xl border bg-card">
                {overdue.map((c) => (
                  <ReadOnlyRow
                    key={c.key}
                    title={c.title}
                    href={c.href}
                    id={c.inspectId}
                    label={`${commitmentLabel(c)} ${formatDayShort(c.date)}`}
                    meta={statusLabel(c.status)}
                    priority={c.priority}
                    overdue
                  />
                ))}
              </MotionList>
            </section>
          )}
        </div>

        <section
          aria-labelledby="plan-backlog"
          className={cn("min-w-0", view === "planned" && "max-md:hidden")}
        >
          <h2
            id="plan-backlog"
            ref={backlogHeading}
            tabIndex={-1}
            className="font-display text-lg font-medium focus:outline-none"
          >
            Backlog
            <Count n={backlogTotal} />
          </h2>
          {backlog.length === 0 ? (
            <Empty>
              Nothing unplanned. Capture a task to add to the backlog.
            </Empty>
          ) : (
            <MotionList className="divide-y rounded-xl border bg-card">
              {backlog.map((row) => (
                <DeskRow
                  key={row.id}
                  row={row}
                  day={day}
                  pending={pendingId === row.id}
                  onMove={move}
                  mode="backlog"
                />
              ))}
            </MotionList>
          )}
          {backlogTotal > backlogShown && (
            <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
              <span>
                Showing {backlogOffset + 1}–{backlogOffset + backlogShown} of{" "}
                {backlogTotal}.
              </span>
              {backlogPrevHref && (
                <Button asChild variant="outline" size="sm">
                  <Link href={backlogPrevHref} scroll={false}>
                    Previous {backlogPageSize}
                  </Link>
                </Button>
              )}
              {backlogNextHref && (
                <Button asChild variant="outline" size="sm">
                  <Link href={backlogNextHref} scroll={false}>
                    Next {backlogPageSize}
                  </Link>
                </Button>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function Count({ n }: { n: number }) {
  return (
    <span className="ml-2 text-sm font-normal text-muted-foreground">{n}</span>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-xl border border-dashed bg-muted/30 px-4 py-3 text-sm text-muted-foreground">
      {children}
    </p>
  );
}

function DateJump({ day, jumpHref }: { day: string; jumpHref: string }) {
  const router = useRouter();
  const [value, setValue] = React.useState(day);
  React.useEffect(() => setValue(day), [day]);
  return (
    <form
      className="flex items-center gap-2 max-md:w-full"
      onSubmit={(event) => {
        event.preventDefault();
        if (/^\d{4}-\d{2}-\d{2}$/.test(value))
          router.push(jumpHref.replace("DATE", value), { scroll: false });
      }}
    >
      <label className="sr-only" htmlFor="plan-date">
        Go to date
      </label>
      <Input
        id="plan-date"
        type="date"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        className="min-h-11 w-40 min-w-0 max-md:flex-1 md:min-h-9"
      />
      <Button type="submit" variant="outline" className={btn}>
        Go
      </Button>
    </form>
  );
}

function Meta({ row, day }: { row: DeskRowView; day: string }) {
  const parts = [
    row.kind === "assignment" ? "Assignment" : null,
    row.startDate && row.kind === "assignment" && row.startDate !== day
      ? `Planned ${formatDayShort(row.startDate)}`
      : null,
    row.dueDate
      ? `${row.overdue ? "Overdue, deadline" : "Deadline"} ${formatDayShort(row.dueDate)}`
      : "No deadline",
    row.alsoDue ? "Planned and due this day" : null,
    row.projectTitle
  ].filter(Boolean);
  return (
    <p
      className={cn(
        "break-words text-xs text-muted-foreground",
        row.overdue && "text-destructive"
      )}
    >
      {parts.join(" · ")}
    </p>
  );
}

function DeskRow({
  row,
  day,
  pending,
  onMove,
  mode
}: {
  row: DeskRowView;
  day: string;
  pending: boolean;
  onMove: (row: DeskRowView, startDate: string | null) => void;
  mode: "backlog" | "planned";
}) {
  const [picking, setPicking] = React.useState(false);
  const [menu, setMenu] = React.useState(false);
  const firstMoveRef = React.useRef<HTMLButtonElement>(null);
  const [date, setDate] = React.useState(row.startDate ?? day);
  const pickerRef = React.useRef<HTMLInputElement>(null);
  const toggleRef = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => {
    if (picking) pickerRef.current?.focus();
  }, [picking]);
  React.useEffect(() => {
    if (menu) firstMoveRef.current?.focus();
  }, [menu]);
  const act = (startDate: string | null) => {
    setPicking(false);
    setMenu(false);
    onMove(row, startDate);
  };
  return (
    <li
      data-key={row.id}
      aria-busy={pending}
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2",
        row.overdue && "border-l-2 border-l-destructive",
        pending && "opacity-60"
      )}
    >
      <div className="min-w-0 flex-1 basis-0 md:basis-56">
        <Link
          href={row.href}
          scroll={false}
          data-inspector-link={row.id}
          aria-label={`Open ${row.title}`}
          className="flex min-h-11 items-center break-words rounded text-sm font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:block md:min-h-0"
        >
          {row.title}
        </Link>
        <Meta row={row} day={day} />
      </div>
      {row.priority !== "medium" && (
        <Badge className={cn("shrink-0", priorityClass(row.priority))}>
          {row.priority}
        </Badge>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {mode === "backlog" ? (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className={btn}
            title={`Plan for ${formatDayShort(day)}`}
            disabled={pending}
            aria-label={`Plan ${row.title} for ${formatDayShort(day)}`}
            onClick={() => act(day)}
          >
            Plan
          </Button>
        ) : (
          <>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className={btn}
              disabled={pending}
              aria-label={`Unplan ${row.title}`}
              title="Move back to the backlog"
              onClick={() => act(null)}
            >
              Unplan
            </Button>
            <Button
              ref={toggleRef}
              type="button"
              size="sm"
              variant="outline"
              className={btn}
              disabled={pending}
              aria-expanded={menu}
              aria-controls={`plan-move-${row.id}`}
              aria-label={`Move ${row.title}`}
              onClick={() => {
                setPicking(false);
                setMenu((open) => !open);
              }}
            >
              Move
              <ChevronDown
                className={cn("ml-1 h-4 w-4", menu && "rotate-180")}
                aria-hidden="true"
              />
            </Button>
          </>
        )}
        {mode === "backlog" && (
          <Button
            ref={toggleRef}
            type="button"
            size="sm"
            variant="ghost"
            className={btn}
            disabled={pending}
            aria-expanded={picking}
            aria-label={`Choose another day for ${row.title}`}
            onClick={() => setPicking((open) => !open)}
          >
            <CalendarDays className="h-4 w-4 md:hidden" aria-hidden="true" />
            <span className="hidden md:inline">Other day</span>
          </Button>
        )}
      </div>
      <Collapse
        open={menu && mode === "planned"}
        id={`plan-move-${row.id}`}
        role="group"
        aria-label={`Move ${row.title}`}
        className="flex w-full flex-wrap items-center gap-2"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            setMenu(false);
            toggleRef.current?.focus();
          }
        }}
      >
        <Button
          ref={firstMoveRef}
          type="button"
          size="sm"
          variant="outline"
          className={btn}
          disabled={pending}
          aria-label={`Move ${row.title} to ${formatDayShort(shiftDayKey(day, -1))}`}
          onClick={() => act(shiftDayKey(day, -1))}
        >
          Day before
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className={btn}
          disabled={pending}
          aria-label={`Move ${row.title} to ${formatDayShort(shiftDayKey(day, 1))}`}
          onClick={() => act(shiftDayKey(day, 1))}
        >
          Day after
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className={btn}
          disabled={pending}
          aria-label={`Choose another day for ${row.title}`}
          onClick={() => {
            setMenu(false);
            setPicking(true);
          }}
        >
          Other day
        </Button>
      </Collapse>

      {picking && (
        <form
          className="flex w-full flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (/^\d{4}-\d{2}-\d{2}$/.test(date)) act(date);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation();
              setPicking(false);
              toggleRef.current?.focus();
            }
          }}
        >
          <label className="sr-only" htmlFor={`plan-day-${row.id}`}>
            Plan {row.title} for this date
          </label>
          <Input
            id={`plan-day-${row.id}`}
            ref={pickerRef}
            type="date"
            value={date}
            onChange={(event) => setDate(event.target.value)}
            className="min-h-11 w-40 md:min-h-9"
          />
          <Button type="submit" size="sm" className={btn} disabled={pending}>
            Set day
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className={btn}
            onClick={() => {
              setPicking(false);
              toggleRef.current?.focus();
            }}
          >
            Cancel
          </Button>
        </form>
      )}
    </li>
  );
}

function ReadOnlyRow({
  title,
  href,
  id,
  label,
  meta,
  priority,
  overdue = false
}: {
  title: string;
  href: string;
  id: string;
  label: string;
  meta: string;
  priority: string;
  overdue?: boolean;
}) {
  return (
    <li
      data-key={id}
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2",
        overdue && "border-l-2 border-l-destructive"
      )}
    >
      <div className="min-w-0 flex-1 basis-0 md:basis-56">
        <Link
          href={href}
          scroll={false}
          data-inspector-link={id}
          aria-label={`Open ${title}`}
          className="flex min-h-11 items-center break-words rounded text-sm font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:block md:min-h-0"
        >
          {title}
        </Link>
        <p className="break-words text-xs text-muted-foreground">
          {label} · {meta}
        </p>
      </div>
      {priority !== "medium" && (
        <Badge className={cn("shrink-0", priorityClass(priority))}>
          {priority}
        </Badge>
      )}
    </li>
  );
}
