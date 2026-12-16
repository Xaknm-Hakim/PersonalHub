import Link from "next/link";
import { CalendarCheck, CheckCircle2, Flag, Target } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { FilterBar, filterControl } from "@/components/workbench/filter-bar";
import { PrayerDaySummary } from "@/components/prayer/prayer-day-summary";
import { loadPrayerSummaries } from "@/features/prayers/service";
import { InspectorLayout } from "@/components/workbench/inspector-layout";
import {
  workbenchCalendarItems,
  type CalendarKind,
  type WorkbenchCalendarEntry
} from "@/features/calendar/workbench";
import {
  agendaDays,
  agendaGroups,
  isSameDay,
  monthStartOf,
  parseDay,
  parseMonth,
  parseView,
  rangeLabel,
  shiftAnchor,
  viewDays,
  type CalendarView
} from "@/lib/calendar-view";
import { taskStatuses } from "@/lib/constants";
import { dateOnly, todayDateOnly } from "@/lib/domain/dates";
import { cn, statusLabel } from "@/lib/utils";
import { inspectHref, newTaskHref, patchHref } from "@/lib/workbench-context";
import { inspectorSelection } from "@/lib/workbench-inspector";
import { SlidingGroup } from "@/components/workbench/motion";

type Params = Record<string, string | string[] | undefined>;
const one = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;

const weekdayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH_CELL_LIMIT = 3;

/**
 * Each kind has its own colour, icon and written label, so none of them
 * depends on colour alone.
 */
const kindStyle: Record<
  CalendarKind,
  { label: string; icon: typeof Flag; box: string }
> = {
  planned: {
    label: "Planned",
    icon: CalendarCheck,
    box: "border-l-sky-600 bg-sky-50 text-sky-950 dark:border-l-sky-400 dark:bg-sky-950/50 dark:text-sky-50"
  },
  deadline: {
    label: "Deadline",
    icon: Flag,
    box: "border-l-amber-600 bg-amber-50 text-amber-950 dark:border-l-amber-400 dark:bg-amber-950/50 dark:text-amber-50"
  },
  target: {
    label: "Project target",
    icon: Target,
    box: "border-l-violet-600 border-dashed bg-violet-50 text-violet-950 dark:border-l-violet-400 dark:bg-violet-950/50 dark:text-violet-50"
  },
  completed: {
    label: "Project completed",
    icon: CheckCircle2,
    box: "border-l-muted-foreground bg-muted/50 text-muted-foreground"
  }
};

function EntryLink({
  entry,
  href,
  compact = false
}: {
  entry: WorkbenchCalendarEntry;
  href: string;
  compact?: boolean;
}) {
  const style = kindStyle[entry.kind];
  const Icon = style.icon;
  const label =
    entry.kind === "deadline" && entry.entity === "assignment"
      ? "Assignment deadline"
      : entry.kind === "deadline" && entry.alsoPlanned
        ? "Planned and due"
        : style.label;
  return (
    <Link
      href={href}
      scroll={false}
      data-inspector-link={entry.inspectId}
      className={cn(
        "flex min-h-11 items-center rounded-md border border-l-4 px-2 py-1 text-xs hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:block md:min-h-0",
        style.box,
        entry.overdue && "border-destructive",
        entry.closed && "opacity-70"
      )}
    >
      <span className="flex items-center gap-1 font-medium">
        <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>{label}</span>
        {entry.overdue && (
          <span className="text-destructive dark:text-red-300"> · Overdue</span>
        )}
      </span>
      <span
        className={cn(
          "block break-words",
          compact ? "line-clamp-3" : "",
          entry.closed && "line-through"
        )}
      >
        {entry.title}
      </span>
    </Link>
  );
}

function Legend() {
  return (
    <ul
      aria-label="Legend"
      className="mb-4 flex flex-wrap gap-x-4 gap-y-1 text-xs"
    >
      {(["planned", "deadline", "target"] as const).map((kind) => {
        const { label, icon: Icon, box } = kindStyle[kind];
        return (
          <li key={kind} className="flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className={cn(
                "inline-flex h-5 w-5 items-center justify-center rounded border border-l-4",
                box
              )}
            >
              <Icon className="h-3 w-3" />
            </span>
            {label}
            <span className="text-muted-foreground">
              {kind === "planned"
                ? "(start date)"
                : kind === "deadline"
                  ? "(task due, assignment deadline)"
                  : "(project target date)"}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The v5 Workbench Calendar. Same route and URLs as v4.0: view, date, legacy
 * month, type and status parameters keep their meaning. Items open in the
 * shared inspector without leaving the calendar, and a day can start a new task.
 */
export async function WorkbenchCalendar({ params }: { params: Params }) {
  const base = "/calendar";
  const view = parseView(one(params.view));
  const today = todayDateOnly();
  const todayKey = dateOnly(today)!;
  const anchor =
    parseDay(one(params.date)) ??
    parseMonth(one(params.month)) ??
    (view === "week" ? today : monthStartOf(today));
  const type = one(params.type) ?? "";
  const status = one(params.status) ?? "";
  const days = viewDays(view, anchor);
  const events = await workbenchCalendarItems(days[0], days.at(-1)!, {
    type: type || undefined,
    status: status || undefined
  });
  const groups = agendaGroups(agendaDays(view, anchor), events);
  const prayers = await loadPrayerSummaries(
    dateOnly(days[0])!,
    dateOnly(days.at(-1)!)!
  );
  const label = rangeLabel(view, anchor);
  // Parameters that survive navigation and inspecting: the period and filters.
  const context = {
    view,
    date: dateOnly(anchor)!,
    ...(type ? { type } : {}),
    ...(status ? { status } : {}),
    ...(one(params.edit) ? { edit: one(params.edit)! } : {})
  };
  const period = (nextView: CalendarView, nextAnchor: Date) =>
    patchHref(
      base,
      { ...context, view: nextView, date: dateOnly(nextAnchor)! },
      { edit: null, new: null, due: null, start: null, month: null }
    );
  const open = (id: string) => inspectHref(base, context, id);
  const addTask = (day: string) => newTaskHref(base, context, { due: day });
  const selection = inspectorSelection(params);
  const filterCount = [type, status].filter(Boolean).length;
  const weekHref = (day: string) =>
    patchHref(base, context, {
      view: "week",
      date: day,
      edit: null,
      new: null,
      due: null
    });

  return (
    <>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-medium">Calendar</h1>
          <p className="mt-1 text-sm text-muted-foreground">{label}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" className="min-h-11 md:min-h-9">
            <Link
              href={period(view, shiftAnchor(view, anchor, -1))}
              scroll={false}
            >
              Previous
            </Link>
          </Button>
          <Button asChild variant="secondary" className="min-h-11 md:min-h-9">
            <Link
              href={period(view, view === "week" ? today : monthStartOf(today))}
              scroll={false}
            >
              Today
            </Link>
          </Button>
          <Button asChild variant="outline" className="min-h-11 md:min-h-9">
            <Link
              href={period(view, shiftAnchor(view, anchor, 1))}
              scroll={false}
            >
              Next
            </Link>
          </Button>
          <SlidingGroup
            as="nav"
            aria-label="Calendar view"
            className="flex gap-2"
          >
            {(["week", "month"] as const).map((option) => (
              <Button
                key={option}
                asChild
                variant={option === view ? "default" : "outline"}
                className="min-h-11 md:min-h-9"
              >
                <Link
                  href={period(option, anchor)}
                  scroll={false}
                  aria-current={option === view ? "page" : undefined}
                >
                  {option === "week" ? "Week" : "Month"}
                </Link>
              </Button>
            ))}
          </SlidingGroup>
        </div>
      </div>

      <FilterBar
        key={`${view}|${type}|${status}|${dateOnly(anchor)}`}
        action={base}
        label="Calendar filters"
        selection={selection.mode === "edit" ? selection.id : undefined}
        resetHref={patchHref(base, { view, date: dateOnly(anchor)! }, {})}
        activeCount={filterCount}
      >
        <input type="hidden" name="view" value={view} />
        <input type="hidden" name="date" value={dateOnly(anchor)!} />
        <Select
          name="type"
          aria-label="Type filter"
          defaultValue={type}
          className={filterControl}
        >
          <option value="">All types</option>
          <option value="task">Tasks</option>
          <option value="assignment">Assignments</option>
          <option value="project">Projects</option>
        </Select>
        <Select
          name="status"
          aria-label="Status filter"
          defaultValue={status}
          className={filterControl}
        >
          <option value="">All statuses</option>
          {taskStatuses.map((s) => (
            <option key={s} value={s}>
              {statusLabel(s)}
            </option>
          ))}
          <option value="not_started">Not started</option>
          <option value="in_progress">In progress</option>
          <option value="active">Active</option>
          <option value="paused">Paused</option>
          <option value="completed">Completed</option>
        </Select>
      </FilterBar>
      <Legend />

      <InspectorLayout base={base} params={params}>
        {/* Mobile agenda: one section per day in date order. */}
        <section
          aria-label={`Agenda, ${label}`}
          className="space-y-4 sm:hidden"
        >
          {groups.map((group) => (
            <div key={group.key} className="rounded-lg border bg-card p-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <h2 className="text-sm font-medium">
                  {weekdayNames[group.day.getUTCDay()]} {group.day.getUTCDate()}{" "}
                  {isSameDay(group.day, today) ? (
                    <span className="text-muted-foreground">(today)</span>
                  ) : null}
                </h2>
                <Button asChild variant="ghost" size="sm" className="min-h-11">
                  <Link
                    href={addTask(group.key)}
                    scroll={false}
                    aria-label={`Add task on ${group.key}`}
                  >
                    Add task
                  </Link>
                </Button>
              </div>
              <div className="mb-2">
                <PrayerDaySummary summary={prayers.get(group.key)} />
              </div>
              {group.items.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Nothing scheduled.
                </p>
              ) : null}
              <ul className="space-y-1">
                {group.items.map((entry) => (
                  <li key={entry.key}>
                    <EntryLink entry={entry} href={open(entry.inspectId)} />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>

        {/* Desktop grid: a week or a month, with an add-task link on each day. */}
        <div className="hidden overflow-x-auto rounded-lg border sm:block">
          <div className="grid min-w-[760px] grid-cols-7 bg-card text-sm">
            {weekdayNames.map((name) => (
              <div
                key={name}
                className="border-b bg-muted/40 p-3 font-medium text-muted-foreground"
              >
                {name}
              </div>
            ))}
            {days.map((day) => {
              const key = dateOnly(day)!;
              const entries = events.filter((e) => e.date === key);
              const inPeriod =
                view === "week" || day.getUTCMonth() === anchor.getUTCMonth();
              const isToday = key === todayKey;
              const shown =
                view === "month" ? entries.slice(0, MONTH_CELL_LIMIT) : entries;
              const hidden = entries.length - shown.length;
              return (
                <div
                  key={key}
                  data-day={key}
                  className={cn(
                    view === "week" ? "min-h-56" : "min-h-32",
                    "min-w-0 border-b border-r p-2",
                    inPeriod ? "bg-card" : "bg-muted/20"
                  )}
                >
                  <div className="flex items-center justify-between gap-1">
                    <p
                      className={cn(
                        isToday
                          ? "rounded-full bg-primary px-2 text-primary-foreground"
                          : inPeriod
                            ? "font-medium"
                            : "text-muted-foreground"
                      )}
                    >
                      {day.getUTCDate()}
                    </p>
                    <Link
                      href={addTask(key)}
                      scroll={false}
                      aria-label={`Add task on ${key}`}
                      className="inline-flex min-h-9 items-center rounded px-1 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      + Task
                    </Link>
                  </div>
                  <div className="mt-2">
                    <PrayerDaySummary summary={prayers.get(key)} />
                  </div>
                  <div className="mt-2 space-y-1">
                    {shown.map((entry) => (
                      <EntryLink
                        key={entry.key}
                        entry={entry}
                        href={open(entry.inspectId)}
                        compact={view === "month"}
                      />
                    ))}
                    {hidden > 0 && (
                      <Link
                        href={weekHref(key)}
                        scroll={false}
                        className="block rounded px-2 py-1 text-xs font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        +{hidden} more, open this week
                      </Link>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        <p className="mt-4 text-xs text-muted-foreground">
          Google Calendar sync sends your dates out only. Events that exist in
          Google Calendar are not read back, so they are not shown here.
        </p>
      </InspectorLayout>
    </>
  );
}
