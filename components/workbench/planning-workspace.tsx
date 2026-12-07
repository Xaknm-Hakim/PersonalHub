import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { FilterBar, filterControl } from "@/components/workbench/filter-bar";
import { InspectorLayout } from "@/components/workbench/inspector-layout";
import { PlanningDesk } from "@/components/workbench/planning-desk";
import { planningDeskData } from "@/features/planning/desk-query";
import { parseDay, weekStartOf } from "@/lib/calendar-view";
import { priorities } from "@/lib/constants";
import { dateOnly, todayDateOnly } from "@/lib/domain/dates";
import {
  inspectHref,
  newTaskHref,
  patchHref,
  shiftDayKey
} from "@/lib/workbench-context";
import { inspectorSelection } from "@/lib/workbench-inspector";

type Params = Record<string, string | string[] | undefined>;
const one = (value: string | string[] | undefined) =>
  (Array.isArray(value) ? value[0] : value) ?? "";

/**
 * The v5 Planning Desk workspace (Plan). The selected day, the filters and the
 * inspector selection are all URL parameters, so every move keeps its context
 * and the browser back button steps through days and selections.
 */
export async function PlanningWorkspace({ params }: { params: Params }) {
  const today = dateOnly(todayDateOnly())!;
  const requested = parseDay(one(params.date));
  const day = requested ? dateOnly(requested)! : today;
  const q = one(params.q).trim();
  const priority = (priorities as readonly string[]).includes(
    one(params.priority)
  )
    ? one(params.priority)
    : "";
  const weekStart = dateOnly(weekStartOf(parseDay(day)!))!;
  const weekDays = Array.from({ length: 7 }, (_, i) =>
    shiftDayKey(weekStart, i)
  );
  const backlogPage = Math.max(
    1,
    Number.parseInt(one(params.backlog), 10) || 1
  );
  const data = await planningDeskData(day, today, weekDays, {
    q: q || undefined,
    priority: priority || undefined,
    backlogPage
  });
  const base = "/planning";
  const context = {
    ...params,
    date: day === today && !requested ? undefined : day
  };
  const withDay = (key: string) =>
    patchHref(base, context, { date: key === today ? null : key });
  const open = (id: string) => inspectHref(base, context, id);
  const view = <T extends { id: string }>(rows: T[]) =>
    rows.map((row) => ({ ...row, href: open(row.id) }));
  const filterCount = [q, priority].filter(Boolean).length;
  // Phone-only: Planned and Backlog are separate views, addressable as ?view=backlog.
  const deskView = one(params.view) === "backlog" ? "backlog" : "planned";
  const selection = inspectorSelection(params);
  return (
    <>
      <InspectorLayout base={base} params={context}>
        <PlanningDesk
          day={day}
          today={today}
          prevHref={withDay(shiftDayKey(day, -1))}
          nextHref={withDay(shiftDayKey(day, 1))}
          todayHref={withDay(today)}
          view={deskView}
          plannedViewHref={patchHref(base, context, { view: null })}
          backlogViewHref={patchHref(base, context, { view: "backlog" })}
          activeFilterCount={filterCount}
          jumpHref={patchHref(base, context, { date: "DATE" })}
          newTaskHref={newTaskHref(base, context, { start: day })}
          strip={data.strip.map((s) => ({ ...s, href: withDay(s.day) }))}
          backlog={view(data.backlog)}
          backlogTotal={data.backlogTotal}
          backlogOffset={(data.backlogPage - 1) * data.backlogPageSize}
          backlogShown={data.backlogShown}
          backlogPageSize={data.backlogPageSize}
          backlogNextHref={
            data.backlogPage * data.backlogPageSize < data.backlogTotal
              ? patchHref(base, context, { backlog: String(backlogPage + 1) })
              : undefined
          }
          backlogPrevHref={
            backlogPage > 1
              ? patchHref(base, context, {
                  backlog: backlogPage === 2 ? null : String(backlogPage - 1)
                })
              : undefined
          }
          planned={view(data.planned)}
          deadlines={view(data.deadlines)}
          plannedAssignments={view(
            data.plannedAssignments.map((a) => ({
              ...a,
              projectTitle: null,
              kind: "assignment" as const
            }))
          )}
          commitments={data.commitments.map((c) => ({
            ...c,
            href: open(c.inspectId)
          }))}
          overdue={data.overdue.map((c) => ({
            ...c,
            href: open(c.inspectId)
          }))}
          filters={
            <FilterBar
              key={`${q}|${priority}|${day}`}
              action={base}
              label="Planning filters"
              selection={selection.mode === "edit" ? selection.id : undefined}
              resetHref={patchHref(base, context, { q: null, priority: null })}
              activeCount={filterCount}
            >
              <input type="hidden" name="date" value={day} />
              <Input
                name="q"
                aria-label="Search tasks"
                placeholder="Search tasks"
                defaultValue={q}
                className="sm:w-56"
              />
              <Select
                name="priority"
                aria-label="Priority filter"
                defaultValue={priority}
                className={filterControl}
              >
                <option value="">All priorities</option>
                {priorities.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </Select>
            </FilterBar>
          }
        />
      </InspectorLayout>
    </>
  );
}
