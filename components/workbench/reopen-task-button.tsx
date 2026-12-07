"use client";

import { useActionState } from "react";
import {
  reopenTaskWithUndoAction,
  type CompleteTaskResult
} from "@/app/tasks/actions";
import { Button } from "@/components/ui/button";
import { useWorkbenchUndo } from "@/components/workbench/undo-toast";

/** Reopens a done or cancelled task and offers undo through the shared toast. */
export function ReopenTaskButton({
  id,
  title,
  className
}: {
  id: string;
  title: string;
  className?: string;
}) {
  const { begin, report } = useWorkbenchUndo();
  const [state, dispatch] = useActionState(
    async (_previous: CompleteTaskResult, form: FormData) => {
      const ticket = begin();
      const result = await reopenTaskWithUndoAction(form);
      if (result.ok && result.undo)
        report(ticket, { title, record: result.undo });
      return result;
    },
    {} as CompleteTaskResult
  );
  return (
    <form action={dispatch} className={className ?? "shrink-0"}>
      <input type="hidden" name="id" value={id} />
      <Button
        type="submit"
        size="sm"
        variant="outline"
        className="min-h-11 md:min-h-9"
        aria-label={`Reopen ${title}`}
      >
        Reopen
      </Button>
      {state.ok === false && (
        <p role="status" className="text-xs text-destructive">
          {state.message}
        </p>
      )}
    </form>
  );
}
