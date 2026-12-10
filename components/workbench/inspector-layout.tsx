import { notFound } from "next/navigation";
import {
  ContextNoteInspector,
  findContextNote
} from "@/components/workbench/context-note-inspector";
import {
  AssignmentInspector,
  NewTaskInspector,
  ProjectInspector,
  TaskInspector
} from "@/components/workbench/inspector-panels";
import { assignmentById } from "@/features/assignments/service";
import { projectById, findProjects } from "@/features/projects/service";
import { findTags } from "@/features/tags/service";
import { taskById } from "@/features/tasks/service";
import { isDayKey, closedHref } from "@/lib/workbench-context";
import { inspectorSelection, type RawParams } from "@/lib/workbench-inspector";

const first = (params: RawParams, key: string) => {
  if (params instanceof URLSearchParams) return params.get(key) ?? undefined;
  const value = params[key];
  return Array.isArray(value) ? value[0] : value;
};

async function find<T>(lookup: () => Promise<T | null>) {
  try {
    return await lookup();
  } catch {
    // An id that is not a valid identifier is simply not found.
    return null;
  }
}

/**
 * Hosts the shared contextual inspector inside a Workbench workspace. The
 * selection comes from `?edit=<id>` (a task, assignment or project) or
 * `?new=1`, so the workspace keeps its date, view and filters while an item is
 * inspected. `?due=` and `?start=` prefill a new task with a day. On wide
 * screens the inspector is a side panel; below that it is the existing sheet.
 */
export async function InspectorLayout({
  base,
  params,
  closeHref,
  children
}: {
  base: string;
  params: RawParams;
  /** Where closing returns to; defaults to the workspace without a selection. */
  closeHref?: string;
  children: React.ReactNode;
}) {
  const selection = inspectorSelection(params);
  const close = closeHref ?? closedHref(base, params);
  if (selection.mode === "closed") return <>{children}</>;
  const [tags, projects] = await Promise.all([findTags(), findProjects()]);
  let panel: React.ReactNode = null;
  if (selection.mode === "edit") {
    const [task, assignment, project] = await Promise.all([
      find(() => taskById(selection.id)),
      find(() => assignmentById(selection.id)),
      find(() => projectById(selection.id))
    ]);
    if (task)
      panel = (
        <TaskInspector
          task={task}
          projects={projects}
          tags={tags}
          closeHref={close}
        />
      );
    else if (assignment)
      panel = (
        <AssignmentInspector
          assignment={assignment}
          tags={tags}
          closeHref={close}
        />
      );
    else if (project)
      panel = (
        <ProjectInspector
          project={project}
          tasks={project.tasks}
          notes={project.notes}
          closeHref={close}
        />
      );
    else {
      const note = await findContextNote(selection.id);
      if (!note) notFound();
      panel = <ContextNoteInspector note={note} closeHref={close} />;
    }
  } else {
    const start = first(params, "start");
    const due = first(params, "due");
    const defaults = {
      ...(isDayKey(start) ? { startDate: start } : {}),
      ...(isDayKey(due) ? { dueDate: due } : {})
    };
    panel = (
      <NewTaskInspector
        projects={projects}
        tags={tags}
        closeHref={close}
        defaults={Object.keys(defaults).length ? defaults : undefined}
      />
    );
  }
  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px] xl:items-start">
      <div className="min-w-0">{children}</div>
      <div className="min-w-0">{panel}</div>
    </div>
  );
}
