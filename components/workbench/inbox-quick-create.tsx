"use client";
import { useActionState, useEffect, useRef } from "react";
import { quickCaptureTaskAction, type FormState } from "@/app/tasks/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/** One-field capture. No dates are sent, so the task lands in the Inbox. */
export function InboxQuickCreate() {
  const [state, action, pending] = useActionState(
    quickCaptureTaskAction,
    {} as FormState
  );
  const form = useRef<HTMLFormElement>(null);
  const handled = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (state.ok && state.resultId && state.resultId !== handled.current) {
      form.current?.reset();
      handled.current = state.resultId;
    }
  }, [state.ok, state.resultId]);
  return (
    <form
      ref={form}
      action={action}
      aria-label="Add to Inbox"
      className="mb-6 flex flex-wrap items-start gap-2"
    >
      <div className="min-w-0 flex-1 basis-56">
        <label className="sr-only" htmlFor="inbox-title">
          Task title
        </label>
        <Input
          id="inbox-title"
          name="title"
          required
          placeholder="Add a task to the Inbox…"
        />
        {state.fields?.title && (
          <p className="mt-1 text-xs text-destructive">{state.fields.title}</p>
        )}
      </div>
      <Button disabled={pending}>{pending ? "Adding…" : "Add"}</Button>
      {state.message && (
        <p
          role="status"
          className={`basis-full text-xs ${state.ok ? "text-green-700 dark:text-green-400" : "text-destructive"}`}
        >
          {state.message}
        </p>
      )}
    </form>
  );
}
