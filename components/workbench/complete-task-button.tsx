"use client";

import { useActionState } from "react";
import {
  completeTaskWithUndoAction,
  type CompleteTaskResult
} from "@/app/tasks/actions";
import { Button } from "@/components/ui/button";
import { useWorkbenchUndo } from "@/components/workbench/undo-toast";

/**
 * Completes an open task and reports its undo record to the workspace toast.
 * Completion does not wait for the toast: the row leaves the list on revalidation.
 */
export function CompleteTaskButton({
  id,
  title
}: {
  id: string;
  title: string;
}) {
  const { begin, report } = useWorkbenchUndo();
  // The row unmounts when the list revalidates, so the record is reported here,
  // inside the action, rather than from an effect on this component.
  const [state, dispatch] = useActionState(
    async (_previous: CompleteTaskResult, form: FormData) => {
      const ticket = begin();
      const result = await completeTaskWithUndoAction(form);
      if (result.ok && result.undo)
        report(ticket, { title, record: result.undo });
      return result;
    },
    {} as CompleteTaskResult
  );

  return (
    <form action={dispatch} className="shrink-0">
      <input type="hidden" name="id" value={id} />
      <Button
        type="submit"
        size="sm"
        variant="outline"
        aria-label={`Complete ${title}`}
      >
        Complete
      </Button>
      {state.ok === false && (
        <p role="status" className="text-xs text-destructive">
          {state.message}
        </p>
      )}
    </form>
  );
}
