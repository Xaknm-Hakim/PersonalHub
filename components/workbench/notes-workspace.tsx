import Link from "next/link";
import { notFound } from "next/navigation";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { FilterBar, filterControl } from "@/components/workbench/filter-bar";
import {
  NewNoteInspector,
  NoteInspector
} from "@/components/workbench/inspector-panels";
import { findAssignments } from "@/features/assignments/service";
import { findNotes, noteById } from "@/features/notes/service";
import { findProjects } from "@/features/projects/service";
import { findTags } from "@/features/tags/service";
import { findTasks } from "@/features/tasks/service";
import { inspectorSelection, workspaceHref } from "@/lib/workbench-inspector";
import { cn, formatDate } from "@/lib/utils";

type Params = { q?: string; tag?: string; edit?: string; new?: string };

/** The v5 Workbench Notes workspace: list on the left, reading and editing in the inspector. */
export async function WorkbenchNotes({ params }: { params: Params }) {
  const selection = inspectorSelection(params);
  const query = params.q?.trim();
  const [notes, editing, tasks, assignments, projects, tags] =
    await Promise.all([
      findNotes(query, params.tag),
      selection.mode === "edit" ? noteById(selection.id) : null,
      findTasks(),
      findAssignments(),
      findProjects(),
      findTags()
    ]);
  if (selection.mode === "edit" && !editing) notFound();
  const listParams = { q: params.q, tag: params.tag };
  const closeHref = workspaceHref("/notes", listParams, null);
  const activeCount = [params.q, params.tag].filter(Boolean).length;
  const open = selection.mode !== "closed";

  return (
    <>
      <PageHeader
        title="Notes"
        description="Study notes, ideas and references, linked to work when useful."
      />
      <div
        className={
          open
            ? "grid gap-6 xl:grid-cols-[minmax(0,1fr)_440px] xl:items-start"
            : ""
        }
      >
        <section className="min-w-0" aria-label="Notes workspace">
          <FilterBar
            action="/notes"
            label="Note filters"
            selection={editing?.id}
            resetHref="/notes"
            activeCount={activeCount}
            extra={
              <Link
                href={workspaceHref("/notes", listParams, "new")}
                scroll={false}
                className="inline-flex min-h-11 items-center rounded-md px-2 text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9"
              >
                New note
              </Link>
            }
          >
            <Input
              name="q"
              aria-label="Search notes"
              placeholder="Search title or body"
              defaultValue={params.q ?? ""}
              className="sm:w-64"
            />
            <Select
              name="tag"
              aria-label="Tag filter"
              defaultValue={params.tag ?? ""}
              className={filterControl}
            >
              <option value="">All tags</option>
              {tags.map((tag) => (
                <option key={tag.id} value={tag.id}>
                  {tag.name}
                </option>
              ))}
            </Select>
          </FilterBar>
          {notes.length === 0 ? (
            <EmptyState
              title="No notes found"
              message="Create a note or try a different search."
            />
          ) : (
            <ul
              aria-label="Notes"
              className="divide-y rounded-xl border bg-card"
            >
              {notes.map((note) => {
                const selected = editing?.id === note.id;
                const links = [
                  note.linkedTask ? `Task: ${note.linkedTask.title}` : null,
                  note.linkedAssignment
                    ? `${note.linkedAssignment.courseCode}: ${note.linkedAssignment.title}`
                    : null,
                  note.project ? `Project: ${note.project.title}` : null
                ].filter(Boolean);
                return (
                  <li
                    key={note.id}
                    className={cn("px-3 py-3", selected && "bg-accent/60")}
                  >
                    <Link
                      href={workspaceHref("/notes", listParams, {
                        edit: note.id
                      })}
                      scroll={false}
                      data-inspector-link={note.id}
                      aria-current={selected ? "true" : undefined}
                      className="flex min-h-11 items-center break-words rounded font-display text-base font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:block md:min-h-0"
                    >
                      {note.title}
                    </Link>
                    <p className="mt-1 line-clamp-2 break-words text-sm text-muted-foreground">
                      {note.body}
                    </p>
                    <p className="mt-1 break-words text-xs text-muted-foreground">
                      Updated {formatDate(note.updatedAt)}
                      {links.length ? ` · ${links.join(" · ")}` : ""}
                    </p>
                    {note.tags.length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {note.tags.map((tag) => (
                          <Badge key={tag.id}>{tag.name}</Badge>
                        ))}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
        {editing ? (
          <div className="min-w-0">
            <NoteInspector
              note={editing}
              tasks={tasks}
              assignments={assignments}
              projects={projects}
              tags={tags}
              closeHref={closeHref}
            />
          </div>
        ) : selection.mode === "create" ? (
          <div className="min-w-0">
            <NewNoteInspector
              tasks={tasks}
              assignments={assignments}
              projects={projects}
              tags={tags}
              closeHref={closeHref}
            />
          </div>
        ) : null}
      </div>
    </>
  );
}
