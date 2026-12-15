import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select } from "@/components/ui/select";
import {
  timelineItems,
  type TimelineFilters
} from "@/features/timeline/service";
import { addMonths, dateOnly, todayDateOnly } from "@/lib/domain/dates";
import type { PlanningItem } from "@/features/planning/service";
import { formatDate, priorityClass, statusLabel } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { workbenchEnabled } from "@/lib/workbench";
import {
  assignmentStatuses,
  projectStatuses,
  taskStatuses
} from "@/lib/domain/status";

/** Every status the three planning entities can hold, once each, for the filter. */
const allStatuses = [
  ...new Set([...taskStatuses, ...assignmentStatuses, ...projectStatuses])
];
const legacyStatuses = [
  "todo",
  "doing",
  "not_started",
  "in_progress",
  "active",
  "paused",
  "completed"
];

const monthKey = (date: Date) => date.toISOString().slice(0, 7);

/** Oldest day first, then by title, so the list reads as a timeline. */
function chronologicalDays(items: PlanningItem[]) {
  const sorted = [...items].sort(
    (a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title)
  );
  const days: { date: string; items: PlanningItem[] }[] = [];
  for (const item of sorted) {
    const last = days.at(-1);
    if (last && last.date === item.date) last.items.push(item);
    else days.push({ date: item.date, items: [item] });
  }
  return days;
}
function href(params: TimelineFilters, update: Partial<TimelineFilters>) {
  const q = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...params, ...update }))
    if (value) q.set(key, value);
  return `/timeline?${q}`;
}
export default async function TimelinePage({
  searchParams
}: {
  searchParams: Promise<TimelineFilters>;
}) {
  const params = await searchParams;
  const workbench = workbenchEnabled();
  const result = await timelineItems(params, { includePlanned: workbench });
  const range = params.range ?? "this_month";
  const today = todayDateOnly();
  const todayKey = dateOnly(today)!;
  return (
    <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-medium">Timeline</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {range === "all"
              ? "All dated planning items"
              : `${formatDate(result.start)} to ${formatDate(result.end)}`}
          </p>
        </div>
        <div className="flex gap-2">
          <Button asChild variant="outline">
            <Link
              href={href(params, {
                month: monthKey(addMonths(result.month, -1))
              })}
            >
              Previous
            </Link>
          </Button>
          <Button asChild variant="secondary">
            <Link href={href(params, { month: monthKey(today) })}>Today</Link>
          </Button>
          <Button asChild variant="outline">
            <Link
              href={href(params, {
                month: monthKey(addMonths(result.month, 1))
              })}
            >
              Next
            </Link>
          </Button>
        </div>
      </div>
      <form className="mb-4 grid gap-2 rounded-lg border bg-card p-3 sm:grid-cols-4">
        <input type="hidden" name="month" value={monthKey(result.month)} />
        <Select name="type" defaultValue={params.type ?? ""}>
          <option value="">All types</option>
          <option value="task">Tasks</option>
          <option value="assignment">Assignments</option>
          <option value="project">Projects</option>
        </Select>
        <Select name="status" defaultValue={params.status ?? ""}>
          <option value="">All statuses</option>
          {(workbench ? allStatuses : legacyStatuses).map((x) => (
            <option key={x} value={x}>
              {statusLabel(x)}
            </option>
          ))}
        </Select>
        <Select name="range" defaultValue={range}>
          <option value="this_week">This week</option>
          <option value="this_month">This month</option>
          <option value="all">All dates</option>
        </Select>
        <Button variant="secondary">Apply</Button>
      </form>
      <Card>
        <CardHeader>
          <CardTitle>
            {result.items.length} planning{" "}
            {result.items.length === 1 ? "item" : "items"}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-6">
          {result.items.length === 0 ? (
            <p className="rounded border border-dashed p-3 text-sm text-muted-foreground">
              No planning items in this view.
            </p>
          ) : null}
          {chronologicalDays(result.items).map((day) => (
            <section key={day.date} aria-labelledby={`day-${day.date}`}>
              <h2
                id={`day-${day.date}`}
                className="mb-2 font-display text-base font-medium"
              >
                {formatDate(day.date)}
                {day.date === todayKey ? (
                  <span className="ml-2 text-sm font-normal text-muted-foreground">
                    Today
                  </span>
                ) : null}
              </h2>
              <ol className="space-y-2">
                {day.items.map((item) => (
                  <li key={`${item.entity}-${item.id}-${item.event}`}>
                    <Link
                      href={item.href}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3 hover:bg-muted"
                    >
                      <div className="min-w-0">
                        <p className="font-medium">{item.title}</p>
                        <p className="text-sm text-muted-foreground">
                          {item.group.replace(/s$/, "")} ·{" "}
                          {item.event === "planned"
                            ? "planned start"
                            : item.event}
                          {item.startDate
                            ? ` · starts ${formatDate(item.startDate)}`
                            : ""}
                        </p>
                      </div>
                      <div className="flex gap-1">
                        <Badge>{statusLabel(item.status)}</Badge>
                        <Badge className={priorityClass(item.priority)}>
                          {item.priority}
                        </Badge>
                      </div>
                    </Link>
                  </li>
                ))}
              </ol>
            </section>
          ))}
        </CardContent>
      </Card>
    </>
  );
}
