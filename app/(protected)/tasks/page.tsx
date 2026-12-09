import Link from "next/link";
import { notFound } from "next/navigation";
import {
  completeTaskAction,
  deleteTaskFromEditorAction
} from "@/app/tasks/actions";
import { QuickCapture } from "@/components/quick-capture";
import { DeleteControl } from "@/components/delete-control";
import {
  ContextNoteInspector,
  findContextNote
} from "@/components/workbench/context-note-inspector";
import { EditTaskBehavior } from "@/components/edit-task-behavior";
import { TaskForm } from "@/components/forms/task-form";
import { MutationForm } from "@/components/mutation-form";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { findTasks, taskById } from "@/features/tasks/service";
import {
  hasExplicitTaskFilters,
  parseTaskFilters,
  sortTasks,
  taskFilterQuery,
  taskSortLabels,
  taskSorts,
  tasksHref
} from "@/features/tasks/filters";
import { TaskFilterPersistence } from "@/components/task-filter-persistence";
import {
  MobilePanel,
  MobileSectionsProvider,
  MobileToolbar
} from "@/components/mobile-sections";
import { findProjects } from "@/features/projects/service";
import { findTags } from "@/features/tags/service";
import { parseDay } from "@/lib/calendar-view";
import { dateOnly } from "@/lib/domain/dates";
import { priorities, taskStatuses } from "@/lib/constants";
import { isClosed } from "@/lib/domain/status";
import { workbenchEnabled } from "@/lib/workbench";
import { workspaceHref } from "@/lib/workbench-inspector";
import {
  NewTaskInspector,
  TaskInspector
} from "@/components/workbench/inspector-panels";
import { FilterBar, filterControl } from "@/components/workbench/filter-bar";
import { WorkbenchTaskList } from "@/components/workbench/workbench-task-list";
import {
  formatDate,
  isBeforeToday,
  priorityClass,
  statusLabel
} from "@/lib/utils";
export default async function TasksPage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const p = await searchParams;
  // From the calendar: a real calendar date prefills capture's due date.
  const dueDay = parseDay(p.due);
  const dueDefault = dueDay ? dateOnly(dueDay)! : undefined;
  const edit = typeof p.edit === "string" && p.edit ? p.edit : undefined;
  const wb = workbenchEnabled();
  const creating = wb && !edit && p.new === "1";
  const tags = await findTags();
  // Unknown status/priority/tag values are dropped so the controls always
  // describe the filter that produced the list.
  const filters = parseTaskFilters(
    p,
    tags.map((t) => t.id)
  );
  const query = taskFilterQuery(filters);
  const [found, editing, projects] = await Promise.all([
    findTasks(filters),
    edit ? taskById(edit) : null,
    findProjects()
  ]);
  // In the Workbench a note opened from search or Today shares ?edit= with tasks.
  const contextNote =
    wb && edit && !editing ? await findContextNote(edit) : null;
  if (edit && !editing && !contextNote) notFound();
  const tasks = sortTasks(found, filters.sort);
  const listParams = new URLSearchParams(query);
  const inspectorHref = (selection: { edit: string } | "new" | null) =>
    workspaceHref("/tasks", listParams, selection);
  const filtered = query !== "";
  const filterCount = [
    filters.q,
    filters.status,
    filters.priority,
    filters.tagId
  ].filter(Boolean).length;

  return (
    <MobileSectionsProvider
      openOnHash={wb ? undefined : { hash: "#quick-title", id: "capture" }}
    >
      <div className="-mt-3 sm:mt-0">
        <PageHeader
          title="Tasks"
          description={
            wb
              ? "Every task in one list. Capture from anywhere with the Capture button."
              : "Capture work quickly, then add detail only when it helps."
          }
          hideOnMobile
        />
        <TaskFilterPersistence
          due={dueDefault}
          query={query}
          explicit={hasExplicitTaskFilters(p)}
          reset={p.reset !== undefined}
          edit={edit}
          create={creating}
        />
        <MobileToolbar
          items={[
            ...(wb ? [] : [{ id: "capture", label: "New task" }]),
            { id: "filters", label: "Filters", count: filterCount }
          ]}
        />
        {wb ? null : (
          <MobilePanel id="capture" label="New task" focusId="quick-title">
            <div className="sm:mb-6">
              <QuickCapture defaultDueDate={dueDefault} />
            </div>
            {!wb && (
              <details className="mb-6 mt-3 rounded-xl border bg-card sm:hidden">
                <summary className="cursor-pointer rounded-xl px-4 py-3 text-sm font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                  Add details
                </summary>
                <div className="border-t p-4">
                  <TaskForm
                    key="new-task-mobile"
                    task={null}
                    cancelHref={tasksHref(filters)}
                    projects={projects}
                    tags={tags}
                  />
                </div>
              </details>
            )}
          </MobilePanel>
        )}
        <div
          className={
            editing || contextNote || creating
              ? "grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px] xl:items-start"
              : ""
          }
        >
          {wb && editing ? (
            <div className="min-w-0 xl:order-last">
              <TaskInspector
                task={editing}
                projects={projects}
                tags={tags}
                closeHref={inspectorHref(null)}
              />
            </div>
          ) : null}
          {contextNote ? (
            <div className="min-w-0 xl:order-last">
              <ContextNoteInspector
                note={contextNote}
                closeHref={inspectorHref(null)}
              />
            </div>
          ) : null}
          {wb && creating ? (
            <div className="min-w-0 xl:order-last">
              <NewTaskInspector
                projects={projects}
                tags={tags}
                closeHref={inspectorHref(null)}
              />
            </div>
          ) : null}
          {!wb && editing ? (
            <aside
              id="task-editor"
              aria-label="Edit task"
              className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-30 max-h-[70vh] min-w-0 overflow-y-auto rounded-t-xl border-t bg-card shadow-lg xl:order-last xl:sticky xl:top-6 xl:bottom-auto xl:z-auto xl:max-h-none xl:overflow-visible xl:rounded-none xl:border-0 xl:shadow-none"
            >
              <EditTaskBehavior
                panelId="task-editor"
                closeHref={tasksHref(filters)}
              />
              <Card className="border-0 shadow-none xl:border xl:shadow-sm">
                <CardHeader className="flex flex-row items-center justify-between gap-3">
                  <CardTitle>Edit task</CardTitle>
                  <Button asChild variant="ghost" size="sm">
                    <Link
                      href={tasksHref(filters)}
                      aria-label="Close task editor"
                    >
                      Close
                    </Link>
                  </Button>
                </CardHeader>
                <CardContent>
                  <TaskForm
                    key={editing.id}
                    task={editing}
                    cancelHref={tasksHref(filters)}
                    projects={projects}
                    tags={tags}
                  />
                  <div className="mt-6 flex items-center justify-between gap-3 border-t pt-4">
                    <span className="text-xs text-muted-foreground">
                      Deleting removes this task permanently.
                    </span>
                    <DeleteControl
                      action={deleteTaskFromEditorAction}
                      id={editing.id}
                      label="Delete task"
                      returnTo={tasksHref(filters)}
                    />
                  </div>
                </CardContent>
              </Card>
            </aside>
          ) : null}
          <section
            className={`min-w-0 ${editing && !wb ? "pb-[70vh] xl:pb-0" : ""}`}
          >
            {!editing && !wb ? (
              <details className="mb-4 hidden rounded-xl border bg-card sm:block">
                <summary className="cursor-pointer rounded-xl px-4 py-3 text-sm font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                  Add details
                </summary>
                <div className="border-t p-4">
                  <TaskForm
                    key="new-task"
                    task={null}
                    cancelHref={tasksHref(filters)}
                    projects={projects}
                    tags={tags}
                  />
                </div>
              </details>
            ) : null}
            {/* Keyed by the active query so uncontrolled controls remount and
              match the URL after client-side navigation. */}
            <MobilePanel id="filters" label="Filters">
              {wb ? (
                <FilterBar
                  key={query}
                  action="/tasks"
                  label="Task filters"
                  selection={edit}
                  resetHref="/tasks?reset=1"
                  activeCount={filterCount}
                  extra={
                    <Link
                      href={inspectorHref("new")}
                      scroll={false}
                      className="inline-flex min-h-11 items-center rounded-md px-2 text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9"
                    >
                      New task with details
                    </Link>
                  }
                >
                  <Input
                    name="q"
                    aria-label="Search tasks"
                    placeholder="Search tasks"
                    defaultValue={filters.q ?? ""}
                    className="sm:w-56"
                  />
                  <Select
                    name="status"
                    aria-label="Status filter"
                    defaultValue={filters.status ?? ""}
                    className={filterControl}
                  >
                    <option value="">All statuses</option>
                    {taskStatuses.map((s) => (
                      <option key={s} value={s}>
                        {statusLabel(s)}
                      </option>
                    ))}
                  </Select>
                  <Select
                    name="priority"
                    aria-label="Priority filter"
                    defaultValue={filters.priority ?? ""}
                    className={filterControl}
                  >
                    <option value="">All priorities</option>
                    {priorities.map((x) => (
                      <option key={x} value={x}>
                        {x}
                      </option>
                    ))}
                  </Select>
                  <Select
                    name="tagId"
                    aria-label="Tag filter"
                    defaultValue={filters.tagId ?? ""}
                    className={filterControl}
                  >
                    <option value="">All tags</option>
                    {tags.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </Select>
                  <Select
                    name="sort"
                    aria-label="Sort"
                    defaultValue={filters.sort}
                    className={filterControl}
                  >
                    {taskSorts.map((s) => (
                      <option key={s} value={s}>
                        Sort: {taskSortLabels[s]}
                      </option>
                    ))}
                  </Select>
                </FilterBar>
              ) : (
                <form
                  key={query}
                  action="/tasks"
                  aria-label="Task filters"
                  className="mb-4 grid gap-2 rounded-lg border bg-card p-3 sm:grid-cols-2 2xl:grid-cols-3"
                >
                  <Input
                    name="q"
                    aria-label="Search tasks"
                    placeholder="Search tasks"
                    defaultValue={filters.q ?? ""}
                  />
                  <Select
                    name="status"
                    aria-label="Status filter"
                    defaultValue={filters.status ?? ""}
                  >
                    <option value="">All statuses</option>
                    {taskStatuses.map((s) => (
                      <option key={s} value={s}>
                        {statusLabel(s)}
                      </option>
                    ))}
                  </Select>
                  <Select
                    name="priority"
                    aria-label="Priority filter"
                    defaultValue={filters.priority ?? ""}
                  >
                    <option value="">All priorities</option>
                    {priorities.map((x) => (
                      <option key={x} value={x}>
                        {x}
                      </option>
                    ))}
                  </Select>
                  <Select
                    name="tagId"
                    aria-label="Tag filter"
                    defaultValue={filters.tagId ?? ""}
                  >
                    <option value="">All tags</option>
                    {tags.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </Select>
                  <Select
                    name="sort"
                    aria-label="Sort"
                    defaultValue={filters.sort}
                  >
                    {taskSorts.map((s) => (
                      <option key={s} value={s}>
                        Sort: {taskSortLabels[s]}
                      </option>
                    ))}
                  </Select>
                  <div className="flex gap-2 sm:col-span-2 2xl:col-span-1">
                    <Button variant="secondary" className="flex-1">
                      Filter
                    </Button>
                    <Button asChild variant="outline" className="flex-1">
                      <Link href="/tasks?reset=1">Reset filters</Link>
                    </Button>
                  </div>
                </form>
              )}
            </MobilePanel>
            {!tasks.length ? (
              <EmptyState
                title="No tasks found"
                message={
                  filtered
                    ? "No tasks match these filters. Reset filters to see everything."
                    : "Capture a task to get started."
                }
              />
            ) : workbenchEnabled() ? (
              <WorkbenchTaskList
                tasks={tasks}
                editingId={editing?.id}
                hrefFor={(id) => inspectorHref({ edit: id })}
              />
            ) : (
              <div className="divide-y rounded-xl border bg-card">
                {tasks.map((t) => {
                  const overdue =
                    !isClosed("task", t.status) && isBeforeToday(t.dueDate);
                  const selected = editing?.id === t.id;
                  return (
                    <div
                      key={t.id}
                      className={`rounded-lg px-4 py-3 ${selected ? "bg-accent/60" : ""}`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
                        <div className="min-w-0 flex-1">
                          <Link
                            href={tasksHref(filters, { edit: t.id })}
                            aria-current={selected ? "true" : undefined}
                            className="font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            {t.title}
                          </Link>
                          {t.description && (
                            <p className="mt-0.5 line-clamp-2 text-sm text-muted-foreground">
                              {t.description}
                            </p>
                          )}
                          <p className="mt-0.5 text-sm text-muted-foreground">
                            Due {formatDate(t.dueDate)}
                            {t.project ? ` · ${t.project.title}` : ""}
                          </p>
                          {t.tags.length ? (
                            <div className="mt-1.5 flex flex-wrap gap-1">
                              {t.tags.map((x) => (
                                <Badge key={x.id}>{x.name}</Badge>
                              ))}
                            </div>
                          ) : null}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {t.status !== "todo" ? (
                            <Badge>{statusLabel(t.status)}</Badge>
                          ) : null}
                          {t.priority !== "medium" ? (
                            <Badge className={priorityClass(t.priority)}>
                              {t.priority}
                            </Badge>
                          ) : null}
                          {overdue && (
                            <Badge className="border-destructive text-destructive">
                              Overdue
                            </Badge>
                          )}
                        </div>
                      </div>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {t.status !== "done" && (
                          <MutationForm action={completeTaskAction}>
                            <input type="hidden" name="id" value={t.id} />
                            <Button
                              size="sm"
                              variant="secondary"
                              className="min-h-11 sm:min-h-8"
                            >
                              Complete
                            </Button>
                          </MutationForm>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </MobileSectionsProvider>
  );
}
