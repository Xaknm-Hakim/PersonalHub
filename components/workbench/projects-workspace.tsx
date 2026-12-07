import Link from "next/link";
import {
  ContextNoteInspector,
  findContextNote
} from "@/components/workbench/context-note-inspector";
import { notFound } from "next/navigation";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { FilterBar, filterControl } from "@/components/workbench/filter-bar";
import {
  NewProjectInspector,
  ProjectInspector
} from "@/components/workbench/inspector-panels";
import {
  findProjects,
  projectById as findProjectById
} from "@/features/projects/service";
import { priorities, projectStatuses, projectTypes } from "@/lib/constants";
import { isClosed } from "@/lib/domain/status";
import { inspectorSelection, workspaceHref } from "@/lib/workbench-inspector";
import { cn, formatDate, priorityClass, statusLabel } from "@/lib/utils";

const sortOptions = [
  "recently_updated",
  "start_date",
  "target_date",
  "title"
] as const;

type Params = {
  q?: string;
  status?: string;
  type?: string;
  priority?: string;
  sort?: string;
  edit?: string;
  new?: string;
};

/**
 * The v5 Workbench Projects workspace. With no status filter it lists open
 * projects (not completed, archived or abandoned); choose "All statuses" or a
 * specific status to see the rest. Project detail opens in the inspector.
 */
export async function WorkbenchProjects({ params }: { params: Params }) {
  const selection = inspectorSelection(params);
  const status = params.status ?? "";
  const [found, editing] = await Promise.all([
    findProjects({
      q: params.q,
      status: status && status !== "all" ? status : undefined,
      type: params.type,
      priority: params.priority,
      sort: params.sort
    }),
    selection.mode === "edit" ? findProjectById(selection.id) : null
  ]);
  const contextNote =
    selection.mode === "edit" && !editing
      ? await findContextNote(selection.id)
      : null;
  if (selection.mode === "edit" && !editing && !contextNote) notFound();
  const projects = status
    ? found
    : found.filter((p) => !isClosed("project", p.status));
  const listParams = {
    q: params.q,
    status: params.status,
    type: params.type,
    priority: params.priority,
    sort: params.sort
  };
  const closeHref = workspaceHref("/projects", listParams, null);
  const activeCount = [
    params.q,
    params.status,
    params.type,
    params.priority
  ].filter(Boolean).length;
  const open = selection.mode !== "closed";

  return (
    <>
      <PageHeader
        title="Projects"
        description="Open projects with their next action and the work linked to them."
      />
      <div
        className={
          open
            ? "grid gap-6 xl:grid-cols-[minmax(0,1fr)_420px] xl:items-start"
            : ""
        }
      >
        <section className="min-w-0" aria-label="Projects workspace">
          <FilterBar
            action="/projects"
            label="Project filters"
            selection={editing?.id}
            resetHref="/projects"
            activeCount={activeCount}
            extra={
              <Link
                href={workspaceHref("/projects", listParams, "new")}
                scroll={false}
                className="inline-flex min-h-11 items-center rounded-md px-2 text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9"
              >
                New project
              </Link>
            }
          >
            <Input
              name="q"
              aria-label="Search projects"
              placeholder="Search projects"
              defaultValue={params.q ?? ""}
              className="sm:w-56"
            />
            <Select
              name="status"
              aria-label="Status filter"
              defaultValue={params.status ?? ""}
              className={filterControl}
            >
              <option value="">Open projects</option>
              <option value="all">All statuses</option>
              {projectStatuses.map((s) => (
                <option key={s} value={s}>
                  {statusLabel(s)}
                </option>
              ))}
            </Select>
            <Select
              name="type"
              aria-label="Type filter"
              defaultValue={params.type ?? ""}
              className={filterControl}
            >
              <option value="">All types</option>
              {projectTypes.map((t) => (
                <option key={t} value={t}>
                  {statusLabel(t)}
                </option>
              ))}
            </Select>
            <Select
              name="priority"
              aria-label="Priority filter"
              defaultValue={params.priority ?? ""}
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
              name="sort"
              aria-label="Sort"
              defaultValue={params.sort ?? "recently_updated"}
              className={filterControl}
            >
              {sortOptions.map((s) => (
                <option key={s} value={s}>
                  Sort: {statusLabel(s)}
                </option>
              ))}
            </Select>
          </FilterBar>
          {projects.length === 0 ? (
            <EmptyState
              title="No projects found"
              message="Create a project or clear your filters."
            />
          ) : (
            <ul
              aria-label="Projects"
              className="divide-y rounded-xl border bg-card"
            >
              {projects.map((project) => {
                const openTasks = project.tasks.filter(
                  (t) => !isClosed("task", t.status)
                );
                const selected = editing?.id === project.id;
                return (
                  <li
                    key={project.id}
                    className={cn("px-3 py-3", selected && "bg-accent/60")}
                  >
                    <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
                      <Link
                        href={workspaceHref("/projects", listParams, {
                          edit: project.id
                        })}
                        scroll={false}
                        data-inspector-link={project.id}
                        aria-current={selected ? "true" : undefined}
                        className="min-w-0 flex-1 basis-56 break-words rounded font-display text-base font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {project.title}
                      </Link>
                      <div className="flex flex-wrap gap-1">
                        <Badge>{statusLabel(project.status)}</Badge>
                        {project.priority !== "medium" && (
                          <Badge className={priorityClass(project.priority)}>
                            {project.priority}
                          </Badge>
                        )}
                      </div>
                    </div>
                    <p
                      className={cn(
                        "mt-1 break-words text-sm",
                        project.nextAction ? "" : "italic text-muted-foreground"
                      )}
                    >
                      {project.nextAction
                        ? `Next: ${project.nextAction}`
                        : "No next action set"}
                    </p>
                    <p className="mt-1 break-words text-xs text-muted-foreground">
                      {statusLabel(project.type)}
                      {" · "}
                      {openTasks.length === 0
                        ? "No open linked tasks"
                        : `${openTasks.length} open linked ${openTasks.length === 1 ? "task" : "tasks"}`}
                      {project.targetDate
                        ? ` · Target ${formatDate(project.targetDate)}`
                        : ""}
                    </p>
                    {openTasks.length > 0 && (
                      <ul className="mt-1 space-y-0.5 text-xs">
                        {openTasks.slice(0, 2).map((t) => (
                          <li key={t.id} className="break-words">
                            <Link
                              href={`/tasks?edit=${t.id}`}
                              className="text-muted-foreground hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              {t.title}
                              {t.dueDate
                                ? ` · Deadline ${formatDate(t.dueDate)}`
                                : ""}
                            </Link>
                          </li>
                        ))}
                        {openTasks.length > 2 && (
                          <li className="text-muted-foreground">
                            and {openTasks.length - 2} more in the inspector
                          </li>
                        )}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
        {editing ? (
          <div className="min-w-0">
            <ProjectInspector
              project={editing}
              tasks={editing.tasks}
              notes={editing.notes}
              closeHref={closeHref}
            />
          </div>
        ) : contextNote ? (
          <div className="min-w-0">
            <ContextNoteInspector note={contextNote} closeHref={closeHref} />
          </div>
        ) : selection.mode === "create" ? (
          <div className="min-w-0">
            <NewProjectInspector closeHref={closeHref} />
          </div>
        ) : null}
      </div>
    </>
  );
}
