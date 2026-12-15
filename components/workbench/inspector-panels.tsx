import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { deleteTaskFromEditorAction } from "@/app/tasks/actions";
import {
  completeAssignmentAction,
  deleteAssignmentFromInspectorAction
} from "@/features/assignments/actions";
import { deleteProjectFromInspectorAction } from "@/features/projects/actions";
import { deleteNoteFromInspectorAction } from "@/features/notes/actions";
import { AssignmentForm } from "@/features/assignments/components/assignment-form";
import { ProjectForm } from "@/features/projects/components/project-form";
import { NoteForm } from "@/features/notes/components/note-form";
import { TaskForm } from "@/components/forms/task-form";
import { DeleteControl } from "@/components/delete-control";
import { MutationForm } from "@/components/mutation-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Inspector,
  InspectorFacts,
  InspectorSection
} from "@/components/workbench/inspector";
import { CompleteTaskButton } from "@/components/workbench/complete-task-button";
import { ReopenTaskButton } from "@/components/workbench/reopen-task-button";
import { isClosed } from "@/lib/domain/status";
import { formatDate, priorityClass, statusLabel } from "@/lib/utils";

type Tag = { id: string; name: string };
type Option = { id: string; title: string };

function formKey(id: string, updatedAt: Date) {
  // Task forms remount on every saved change so they show the persisted values,
  // including after an undo restores an earlier version. The saved-change toast
  // confirms the save, so losing the inline message is fine. Assignment,
  // project and note forms key on the id alone so their inline "saved" message
  // stays visible.
  return `${id}:${updatedAt.getTime()}`;
}

function LinkList({
  empty,
  items
}: {
  empty: string;
  items: { key: string; href: string; label: string; detail?: string }[];
}) {
  if (!items.length)
    return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="divide-y rounded-lg border">
      {items.map((item) => (
        <li key={item.key}>
          <Link
            href={item.href}
            className="block min-h-11 px-3 py-2 text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <span className="block break-words font-medium">{item.label}</span>
            {item.detail && (
              <span className="block break-words text-xs text-muted-foreground">
                {item.detail}
              </span>
            )}
          </Link>
        </li>
      ))}
    </ul>
  );
}

function TagList({ tags }: { tags: Tag[] }) {
  if (!tags.length)
    return <p className="text-sm text-muted-foreground">No tags.</p>;
  return (
    <div className="flex flex-wrap gap-1">
      {tags.map((tag) => (
        <Badge key={tag.id}>{tag.name}</Badge>
      ))}
    </div>
  );
}

function DangerZone({
  note,
  children
}: {
  note: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
      <span className="min-w-0 flex-1 basis-40 text-xs text-muted-foreground">
        {note}
      </span>
      {children}
    </div>
  );
}

const noteHref = (id: string) => `/notes?edit=${id}`;

export function TaskInspector({
  task,
  projects,
  tags,
  closeHref
}: {
  task: {
    id: string;
    title: string;
    description: string | null;
    status: string;
    priority: string;
    startDate: Date | null;
    dueDate: Date | null;
    completedAt: Date | null;
    projectId: string | null;
    createdAt: Date;
    updatedAt: Date;
    tags: Tag[];
    project: { id: string; title: string; status: string } | null;
    notes: { id: string; title: string }[];
  };
  projects: Option[];
  tags: Tag[];
  closeHref: string;
}) {
  const closed = isClosed("task", task.status);
  return (
    <Inspector
      label="Task"
      title={task.title}
      selectionId={task.id}
      closeHref={closeHref}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Badge>{statusLabel(task.status)}</Badge>
        <Badge className={priorityClass(task.priority)}>{task.priority}</Badge>
        {closed ? (
          <ReopenTaskButton id={task.id} title={task.title} />
        ) : (
          <CompleteTaskButton id={task.id} title={task.title} />
        )}
      </div>
      <InspectorSection title="Edit">
        <TaskForm
          key={formKey(task.id, task.updatedAt)}
          task={task}
          cancelHref={closeHref}
          projects={projects}
          tags={tags}
          withUndo
        />
      </InspectorSection>
      <InspectorSection title="Linked project">
        <LinkList
          empty="Not linked to a project."
          items={
            task.project
              ? [
                  {
                    key: task.project.id,
                    href: `/projects?edit=${task.project.id}`,
                    label: task.project.title,
                    detail: statusLabel(task.project.status)
                  }
                ]
              : []
          }
        />
      </InspectorSection>
      <InspectorSection title="Linked notes">
        <LinkList
          empty="No linked notes."
          items={task.notes.map((n) => ({
            key: n.id,
            href: noteHref(n.id),
            label: n.title
          }))}
        />
      </InspectorSection>
      <InspectorSection title="Tags">
        <TagList tags={task.tags} />
      </InspectorSection>
      <InspectorSection title="Details">
        <InspectorFacts
          facts={[
            { label: "Planned", value: formatDate(task.startDate) },
            { label: "Deadline", value: formatDate(task.dueDate) },
            { label: "Completed", value: formatDate(task.completedAt) },
            { label: "Created", value: formatDate(task.createdAt) },
            { label: "Updated", value: formatDate(task.updatedAt) }
          ]}
        />
      </InspectorSection>
      <DangerZone note="Deleting removes this task permanently and cannot be undone.">
        <DeleteControl
          action={deleteTaskFromEditorAction}
          id={task.id}
          label="Delete task"
          returnTo={closeHref}
        />
      </DangerZone>
    </Inspector>
  );
}

export function NewTaskInspector({
  projects,
  tags,
  closeHref,
  defaults
}: {
  projects: Option[];
  tags: Tag[];
  closeHref: string;
  defaults?: { startDate?: string; dueDate?: string };
}) {
  return (
    <Inspector
      label="New"
      title="New task"
      selectionId={null}
      closeHref={closeHref}
    >
      <TaskForm
        key={`new-task:${defaults?.startDate ?? ""}:${defaults?.dueDate ?? ""}`}
        task={null}
        defaults={defaults}
        cancelHref={closeHref}
        projects={projects}
        tags={tags}
      />
    </Inspector>
  );
}

export function AssignmentInspector({
  assignment,
  tags,
  closeHref
}: {
  assignment: {
    id: string;
    courseCode: string;
    courseName: string;
    title: string;
    description: string | null;
    type: string;
    status: string;
    priority: string;
    startDate: Date | null;
    deadline: Date;
    completedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
    tags: Tag[];
    notes: { id: string; title: string }[];
  };
  tags: Tag[];
  closeHref: string;
}) {
  const closed = isClosed("assignment", assignment.status);
  return (
    <Inspector
      label="Assignment"
      title={`${assignment.courseCode}: ${assignment.title}`}
      selectionId={assignment.id}
      closeHref={closeHref}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Badge>{statusLabel(assignment.type)}</Badge>
        <Badge>{statusLabel(assignment.status)}</Badge>
        <Badge className={priorityClass(assignment.priority)}>
          {assignment.priority}
        </Badge>
        {!closed && (
          <MutationForm action={completeAssignmentAction} className="shrink-0">
            <input type="hidden" name="id" value={assignment.id} />
            <Button
              type="submit"
              size="sm"
              variant="outline"
              className="min-h-11 md:min-h-9"
              aria-label={`Complete ${assignment.title}`}
            >
              Complete
            </Button>
          </MutationForm>
        )}
      </div>
      <InspectorSection title="Edit">
        <AssignmentForm
          key={assignment.id}
          assignment={assignment}
          tags={tags}
          cancelHref={closeHref}
        />
      </InspectorSection>
      <InspectorSection title="Linked notes">
        <LinkList
          empty="No linked notes."
          items={assignment.notes.map((n) => ({
            key: n.id,
            href: noteHref(n.id),
            label: n.title
          }))}
        />
      </InspectorSection>
      <InspectorSection title="Tags">
        <TagList tags={assignment.tags} />
      </InspectorSection>
      <InspectorSection title="Details">
        <InspectorFacts
          facts={[
            { label: "Course", value: assignment.courseName },
            { label: "Planned", value: formatDate(assignment.startDate) },
            { label: "Deadline", value: formatDate(assignment.deadline) },
            { label: "Completed", value: formatDate(assignment.completedAt) },
            { label: "Updated", value: formatDate(assignment.updatedAt) }
          ]}
        />
      </InspectorSection>
      <DangerZone note="Deleting removes this assignment permanently and cannot be undone.">
        <DeleteControl
          action={deleteAssignmentFromInspectorAction}
          id={assignment.id}
          label="Delete assignment"
          returnTo={closeHref}
        />
      </DangerZone>
    </Inspector>
  );
}

export function NewAssignmentInspector({
  tags,
  closeHref
}: {
  tags: Tag[];
  closeHref: string;
}) {
  return (
    <Inspector
      label="New"
      title="New assignment"
      selectionId={null}
      closeHref={closeHref}
    >
      <AssignmentForm
        key="new-assignment"
        assignment={null}
        tags={tags}
        cancelHref={closeHref}
        expanded
      />
    </Inspector>
  );
}

type ProjectRecord = Parameters<typeof ProjectForm>[0]["project"] & {};

export function ProjectInspector({
  project,
  tasks,
  notes,
  closeHref
}: {
  project: NonNullable<ProjectRecord>;
  tasks: {
    id: string;
    title: string;
    status: string;
    dueDate: Date | null;
  }[];
  notes: { id: string; title: string }[];
  closeHref: string;
}) {
  const open = tasks.filter((t) => !isClosed("task", t.status));
  const closedCount = tasks.length - open.length;
  return (
    <Inspector
      label="Project"
      title={project.title}
      selectionId={project.id}
      closeHref={closeHref}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Badge>{statusLabel(project.status)}</Badge>
        <Badge>{statusLabel(project.type)}</Badge>
        <Badge className={priorityClass(project.priority)}>
          {project.priority}
        </Badge>
      </div>
      <InspectorSection title="Edit">
        <ProjectForm
          key={project.id}
          project={project}
          cancelHref={closeHref}
        />
      </InspectorSection>
      <InspectorSection title={`Open tasks (${open.length})`}>
        <LinkList
          empty="No open linked tasks."
          items={open.map((t) => ({
            key: t.id,
            href: `/tasks?edit=${t.id}`,
            label: t.title,
            detail: t.dueDate ? `Deadline ${formatDate(t.dueDate)}` : undefined
          }))}
        />
        {closedCount > 0 && (
          <p className="mt-1 text-xs text-muted-foreground">
            {closedCount} closed linked {closedCount === 1 ? "task" : "tasks"}{" "}
            not shown.
          </p>
        )}
      </InspectorSection>
      <InspectorSection title="Linked notes">
        <LinkList
          empty="No linked notes."
          items={notes.map((n) => ({
            key: n.id,
            href: noteHref(n.id),
            label: n.title
          }))}
        />
      </InspectorSection>
      {(project.repositoryUrl || project.liveUrl || project.localPath) && (
        <InspectorSection title="Links">
          <div className="space-y-1 text-sm">
            {project.repositoryUrl && (
              <ExternalAnchor href={project.repositoryUrl} label="Repository" />
            )}
            {project.liveUrl && (
              <ExternalAnchor href={project.liveUrl} label="Live link" />
            )}
            {project.localPath && (
              <p className="break-all text-muted-foreground">
                Local: {project.localPath}
              </p>
            )}
          </div>
        </InspectorSection>
      )}
      <InspectorSection title="Details">
        <InspectorFacts
          facts={[
            { label: "Start", value: formatDate(project.startDate) },
            { label: "Target", value: formatDate(project.targetDate) },
            { label: "Completed", value: formatDate(project.completedAt) },
            { label: "Updated", value: formatDate(project.updatedAt) }
          ]}
        />
      </InspectorSection>
      <DangerZone note="Deleting a project keeps its tasks but unlinks them. This cannot be undone.">
        <DeleteControl
          action={deleteProjectFromInspectorAction}
          id={project.id}
          label="Delete project"
          returnTo={closeHref}
        />
      </DangerZone>
    </Inspector>
  );
}

function ExternalAnchor({ href, label }: { href: string; label: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex min-h-11 items-center gap-1 break-all text-teal-700 hover:underline dark:text-teal-300 sm:min-h-0"
    >
      {label}
      <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
    </a>
  );
}

export function NewProjectInspector({ closeHref }: { closeHref: string }) {
  return (
    <Inspector
      label="New"
      title="New project"
      selectionId={null}
      closeHref={closeHref}
    >
      <ProjectForm key="new-project" project={null} cancelHref={closeHref} />
    </Inspector>
  );
}

type NoteRecord = {
  id: string;
  title: string;
  body: string;
  linkedTaskId: string | null;
  linkedAssignmentId: string | null;
  projectId: string | null;
  createdAt: Date;
  updatedAt: Date;
  tags: Tag[];
  linkedTask: { id: string; title: string } | null;
  linkedAssignment: {
    id: string;
    courseCode: string;
    title: string;
  } | null;
  project: { id: string; title: string } | null;
};

export function NoteInspector({
  note,
  tasks,
  assignments,
  projects,
  tags,
  closeHref
}: {
  note: NoteRecord;
  tasks: Option[];
  assignments: { id: string; courseCode: string; title: string }[];
  projects: Option[];
  tags: Tag[];
  closeHref: string;
}) {
  const links = [
    note.linkedTask && {
      key: `t${note.linkedTask.id}`,
      href: `/tasks?edit=${note.linkedTask.id}`,
      label: note.linkedTask.title,
      detail: "Task"
    },
    note.linkedAssignment && {
      key: `a${note.linkedAssignment.id}`,
      href: `/assignments?edit=${note.linkedAssignment.id}`,
      label: `${note.linkedAssignment.courseCode}: ${note.linkedAssignment.title}`,
      detail: "Assignment"
    },
    note.project && {
      key: `p${note.project.id}`,
      href: `/projects?edit=${note.project.id}`,
      label: note.project.title,
      detail: "Project"
    }
  ].filter((x): x is NonNullable<typeof x> => Boolean(x));
  return (
    <Inspector
      label="Note"
      title={note.title}
      selectionId={note.id}
      closeHref={closeHref}
    >
      <InspectorSection title="Note">
        <p className="max-w-prose whitespace-pre-wrap break-words font-display text-base leading-relaxed">
          {note.body}
        </p>
      </InspectorSection>
      <InspectorSection title="Linked work">
        <LinkList
          empty="Not linked to a task, assignment or project."
          items={links}
        />
      </InspectorSection>
      <InspectorSection title="Tags">
        <TagList tags={note.tags} />
      </InspectorSection>
      <InspectorSection title="Details">
        <InspectorFacts
          facts={[
            { label: "Created", value: formatDate(note.createdAt) },
            { label: "Updated", value: formatDate(note.updatedAt) }
          ]}
        />
      </InspectorSection>
      <details className="rounded-lg border" data-testid="note-edit">
        <summary className="min-h-11 cursor-pointer rounded-lg px-3 py-3 text-sm font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          Edit note
        </summary>
        <div className="border-t p-3">
          <NoteForm
            key={note.id}
            note={note}
            tasks={tasks}
            assignments={assignments}
            projects={projects}
            tags={tags}
            cancelHref={closeHref}
          />
        </div>
      </details>
      <DangerZone note="Deleting removes this note permanently and cannot be undone.">
        <DeleteControl
          action={deleteNoteFromInspectorAction}
          id={note.id}
          label="Delete note"
          returnTo={closeHref}
        />
      </DangerZone>
    </Inspector>
  );
}

export function NewNoteInspector({
  tasks,
  assignments,
  projects,
  tags,
  closeHref
}: {
  tasks: Option[];
  assignments: { id: string; courseCode: string; title: string }[];
  projects: Option[];
  tags: Tag[];
  closeHref: string;
}) {
  return (
    <Inspector
      label="New"
      title="New note"
      selectionId={null}
      closeHref={closeHref}
    >
      <NoteForm
        key="new-note"
        note={null}
        tasks={tasks}
        assignments={assignments}
        projects={projects}
        tags={tags}
        cancelHref={closeHref}
      />
    </Inspector>
  );
}
