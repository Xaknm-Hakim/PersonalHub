import { NoteInspector } from "@/components/workbench/inspector-panels";
import { findAssignments } from "@/features/assignments/service";
import { noteById } from "@/features/notes/service";
import { findProjects } from "@/features/projects/service";
import { findTags } from "@/features/tags/service";
import { findTasks } from "@/features/tasks/service";

/**
 * Looks a note up by the `?edit=` id. Null when there is no such note or the
 * id is not a valid identifier, so the host page can fall back to not found.
 */
export async function findContextNote(id: string) {
  try {
    return await noteById(id);
  } catch {
    return null;
  }
}

/**
 * The Notes inspector for a host workspace other than Notes (Today, Inbox,
 * Planning, Calendar, Tasks, Projects, Assignments). It reads and edits the
 * note in place with the same panel the Notes workspace uses.
 */
export async function ContextNoteInspector({
  note,
  closeHref
}: {
  note: NonNullable<Awaited<ReturnType<typeof noteById>>>;
  closeHref: string;
}) {
  const [tasks, assignments, projects, tags] = await Promise.all([
    findTasks(),
    findAssignments(),
    findProjects(),
    findTags()
  ]);
  return (
    <NoteInspector
      note={note}
      tasks={tasks}
      assignments={assignments}
      projects={projects}
      tags={tags}
      closeHref={closeHref}
    />
  );
}
