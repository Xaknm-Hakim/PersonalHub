"use client";
import Link from "next/link";
import { useActionState } from "react";
import { useOptionalWorkbenchUndo } from "@/components/workbench/undo-toast";
import {
  createTaskAction,
  type FormState,
  updateTaskAction,
  updateTaskWithUndoAction
} from "@/app/tasks/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { priorities, taskStatuses } from "@/lib/constants";
import { dateInputValue, statusLabel } from "@/lib/utils";
type Item = { id: string; title: string };
type Tag = { id: string; name: string };
type Task = {
  id: string;
  title: string;
  description: string | null;
  projectId: string | null;
  tags: Tag[];
  status: string;
  priority: string;
  startDate: Date | null;
  dueDate: Date | null;
} | null;
export function TaskForm({
  task,
  projects,
  tags,
  cancelHref = "/tasks",
  withUndo = false,
  defaults
}: {
  /** Prefill for a new task, such as the day picked on the calendar or planning desk. */
  defaults?: { startDate?: string; dueDate?: string };
  /** Workbench inspector: saves through the undo-aware action and offers undo. */
  withUndo?: boolean;
  task: Task;
  /** Where Cancel returns to; the tasks page passes its active filters. */
  cancelHref?: string;
  projects: Item[];
  tags: Tag[];
}) {
  const undo = useOptionalWorkbenchUndo();
  const saveAction = task
    ? withUndo && undo
      ? updateTaskWithUndoAction
      : updateTaskAction
    : createTaskAction;
  const [state, action, pending] = useActionState(
    async (previous: FormState, form: FormData) => {
      const ticket = withUndo ? undo?.begin() : undefined;
      const result = await saveAction(previous, form);
      const notRestored = result.notRestored ?? [];
      if (
        ticket !== undefined &&
        undo &&
        result.ok &&
        (result.undo || notRestored.length > 0)
      )
        undo.report(ticket, {
          title: String(form.get("title") ?? ""),
          record: result.undo ?? null,
          // With a record the toast names the operation (Saved, Rescheduled, ...).
          verb: result.undo ? undefined : "Saved changes to",
          notRestored
        });
      return result;
    },
    {} as FormState
  );

  const error = (name: string) => (
    <>
      {state.fields?.[name] && (
        <p className="mt-1 text-xs text-destructive">{state.fields[name]}</p>
      )}
    </>
  );
  const saved = (name: string, fallback = "") => {
    const value = state.values?.[name];
    return typeof value === "string" ? value : fallback;
  };
  const savedTags = Array.isArray(state.values?.tagIds)
    ? state.values.tagIds
    : typeof state.values?.tagIds === "string"
      ? [state.values.tagIds]
      : undefined;
  return (
    <form action={action} className="space-y-3">
      {task && <input type="hidden" name="id" value={task.id} />}
      <label className="block text-sm font-medium">
        Title
        {withUndo ? (
          // Inspector titles wrap instead of scrolling inside a one-line field.
          <textarea
            className="mt-1 flex min-h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            name="title"
            rows={2}
            required
            defaultValue={saved("title", task?.title ?? "")}
            onKeyDown={(event) => {
              // A title is one line: Enter submits the form rather than inserting a line break.
              if (event.key === "Enter") {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}
          />
        ) : (
          <Input
            className="mt-1"
            name="title"
            required
            defaultValue={saved("title", task?.title ?? "")}
          />
        )}
        {error("title")}
      </label>
      <details open={!!task || !!defaults} className="rounded-md border p-3">
        <summary className="cursor-pointer text-sm font-medium">
          Advanced details
        </summary>
        <div className="mt-3 space-y-3">
          <Textarea
            name="description"
            aria-label="Description"
            placeholder="Description"
            defaultValue={saved("description", task?.description ?? "")}
          />
          <Select
            name="projectId"
            aria-label="Project"
            defaultValue={saved("projectId", task?.projectId ?? "")}
          >
            <option value="">No project</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </Select>
          <fieldset>
            <legend className="text-sm font-medium">Tags</legend>
            <div className="mt-1 flex flex-wrap gap-3">
              {tags.map((t) => (
                <label
                  key={t.id}
                  className="inline-flex min-h-11 items-center text-sm md:min-h-0"
                >
                  <input
                    className="mr-1"
                    type="checkbox"
                    name="tagIds"
                    value={t.id}
                    defaultChecked={
                      savedTags
                        ? savedTags.includes(t.id)
                        : task?.tags.some((x) => x.id === t.id)
                    }
                  />
                  {t.name}
                </label>
              ))}
            </div>
            {error("tagIds")}
          </fieldset>
          <div className="grid grid-cols-2 gap-3">
            <Select
              name="status"
              aria-label="Status"
              defaultValue={saved("status", task?.status ?? "todo")}
            >
              {taskStatuses.map((s) => (
                <option key={s} value={s}>
                  {statusLabel(s)}
                </option>
              ))}
            </Select>
            <Select
              name="priority"
              aria-label="Priority"
              defaultValue={saved("priority", task?.priority ?? "medium")}
            >
              {priorities.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </Select>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="text-sm">
              Start date
              <Input
                className="mt-1"
                type="date"
                name="startDate"
                defaultValue={saved(
                  "startDate",
                  dateInputValue(task?.startDate) || defaults?.startDate || ""
                )}
              />
            </label>
            <label className="text-sm">
              Due date
              <Input
                className="mt-1"
                type="date"
                name="dueDate"
                defaultValue={saved(
                  "dueDate",
                  dateInputValue(task?.dueDate) || defaults?.dueDate || ""
                )}
              />
              {error("dueDate")}
            </label>
          </div>
        </div>
      </details>
      {state.message && (
        <p
          role="status"
          className={
            state.ok ? "text-sm text-green-700" : "text-sm text-destructive"
          }
        >
          {state.message}
        </p>
      )}
      <div className="flex gap-2">
        <Button disabled={pending}>
          {pending ? "Saving…" : task ? "Save task" : "Create task"}
        </Button>
        {task && (
          <Button asChild variant="outline">
            <Link href={cancelHref}>Cancel</Link>
          </Button>
        )}
      </div>
    </form>
  );
}
