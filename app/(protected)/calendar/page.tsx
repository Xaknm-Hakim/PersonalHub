import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { calendarItems } from "@/features/calendar/service";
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
import { dateOnly, todayDateOnly } from "@/lib/domain/dates";
import { WorkbenchCalendar } from "@/components/workbench/workbench-calendar";
import { workbenchEnabled } from "@/lib/workbench";

export const dynamic = "force-dynamic";

type Params = {
  view?: string;
  date?: string;
  month?: string;
  type?: string;
  status?: string;
};
type Filters = { type?: string; status?: string };

const weekdayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function periodHref(view: CalendarView, anchor: Date, filters: Filters) {
  const search = new URLSearchParams({ view, date: dateOnly(anchor)! });
  if (filters.type) search.set("type", filters.type);
  if (filters.status) search.set("status", filters.status);
  return `/calendar?${search}`;
}

/** Opens task capture with the day prefilled as the due date. */
function taskCaptureHref(day: Date) {
  return `/tasks?due=${dateOnly(day)}#quick-title`;
}

function entryClass(overdue: boolean) {
  return overdue
    ? "block rounded-md border border-l-4 border-l-destructive bg-card px-2 py-1 text-xs text-foreground"
    : "block rounded-md border bg-accent/60 px-2 py-1 text-xs text-accent-foreground";
}

export default async function CalendarPage({
  searchParams
}: {
  searchParams: Promise<Params>;
}) {
  const params = await searchParams;
  if (workbenchEnabled()) return <WorkbenchCalendar params={params} />;
  const view = parseView(params.view);
  const today = todayDateOnly();
  // Without a date or legacy month, week view opens on the current week and
  // month view on the current month.
  const anchor =
    parseDay(params.date) ??
    parseMonth(params.month) ??
    (view === "week" ? today : monthStartOf(today));
  const filters: Filters = { type: params.type, status: params.status };
  const days = viewDays(view, anchor);
  const events = await calendarItems(days[0], days.at(-1)!, filters);
  const groups = agendaGroups(agendaDays(view, anchor), events);
  const label = rangeLabel(view, anchor);
  const filterFields = (
    <>
      <input type="hidden" name="view" value={view} />
      <input type="hidden" name="date" value={dateOnly(anchor)!} />
      <Select name="type" defaultValue={params.type ?? ""}>
        <option value="">All types</option>
        <option value="task">Tasks</option>
        <option value="assignment">Assignments</option>
        <option value="project">Projects</option>
      </Select>
      <Select name="status" defaultValue={params.status ?? ""}>
        <option value="">All statuses</option>
        <option value="todo">Todo</option>
        <option value="doing">Doing</option>
        <option value="not_started">Not started</option>
        <option value="in_progress">In progress</option>
        <option value="active">Active</option>
        <option value="paused">Paused</option>
        <option value="completed">Completed</option>
      </Select>
      <Button variant="secondary">Apply</Button>
    </>
  );

  return (
    <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-medium">Calendar</h1>
          <p className="mt-1 text-sm text-muted-foreground">{label}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline">
            <Link
              href={periodHref(view, shiftAnchor(view, anchor, -1), filters)}
            >
              Previous
            </Link>
          </Button>
          <Button asChild variant="secondary">
            <Link href={periodHref(view, today, filters)}>Today</Link>
          </Button>
          <Button asChild variant="outline">
            <Link
              href={periodHref(view, shiftAnchor(view, anchor, 1), filters)}
            >
              Next
            </Link>
          </Button>
          <nav aria-label="Calendar view" className="flex gap-2">
            {(["week", "month"] as const).map((option) => (
              <Button
                key={option}
                asChild
                variant={option === view ? "default" : "outline"}
              >
                <Link
                  href={periodHref(option, anchor, filters)}
                  aria-current={option === view ? "page" : undefined}
                >
                  {option === "week" ? "Week" : "Month"}
                </Link>
              </Button>
            ))}
          </nav>
        </div>
      </div>

      <form className="mb-4 flex flex-wrap gap-2 rounded-lg border bg-card p-3">
        {filterFields}
      </form>

      {/* Mobile agenda: one section per day that has items, in date order. */}
      <section aria-label={`Agenda, ${label}`} className="space-y-4 sm:hidden">
        {groups.map((group) => (
          <div key={group.key} className="rounded-lg border bg-card p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h2 className="text-sm font-medium">
                {weekdayNames[group.day.getUTCDay()]} {group.day.getUTCDate()}{" "}
                {isSameDay(group.day, today) ? (
                  <span className="text-muted-foreground">(today)</span>
                ) : null}
              </h2>
              <Button asChild variant="ghost" size="sm">
                <Link href={taskCaptureHref(group.day)}>Add task</Link>
              </Button>
            </div>
            {group.items.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Nothing scheduled.
              </p>
            ) : null}
            <ul className="space-y-1">
              {group.items.map((entry) => (
                <li key={`${entry.entity}-${entry.id}`}>
                  <Link href={entry.href} className={entryClass(entry.overdue)}>
                    <Badge className="mr-1">
                      {entry.event === "target" ? "Target" : entry.entity}
                    </Badge>
                    {entry.title}
                  </Link>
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
            const entries = events.filter((event) => event.date === key);
            const inPeriod =
              view === "week" || day.getUTCMonth() === anchor.getUTCMonth();
            const isToday = isSameDay(day, today);
            return (
              <div
                key={key}
                className={`${view === "week" ? "min-h-56" : "min-h-32"} border-b border-r p-2 ${
                  inPeriod ? "bg-card" : "bg-muted/20"
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <p
                    className={`${
                      isToday
                        ? "rounded-full bg-primary px-2 text-primary-foreground"
                        : inPeriod
                          ? "font-medium"
                          : "text-muted-foreground"
                    }`}
                  >
                    {day.getUTCDate()}
                  </p>
                  <Link
                    href={taskCaptureHref(day)}
                    aria-label={`Add task on ${key}`}
                    className="rounded text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    + Task
                  </Link>
                </div>
                <div className="mt-2 space-y-1">
                  {entries.map((entry) => (
                    <Link
                      key={`${entry.entity}-${entry.id}`}
                      href={entry.href}
                      className={entryClass(entry.overdue)}
                    >
                      <Badge className="mr-1">
                        {entry.event === "target" ? "Target" : entry.entity}
                      </Badge>
                      {entry.title}
                    </Link>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}
