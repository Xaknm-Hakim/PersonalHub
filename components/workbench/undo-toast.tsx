"use client";

import {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
  useTransition,
  type ReactNode
} from "react";
import { undoTaskAction } from "@/app/tasks/actions";
import { Button } from "@/components/ui/button";
import type { UndoRecord } from "@/lib/undo";
import { describeUndo, listLabels } from "@/lib/undo-copy";
import { useExitingValue } from "@/components/workbench/motion";

type PendingUndo = {
  /** Identifies one completion. Responses for an older id never touch a newer one. */
  id: number;
  title: string;
  verb: string;
  /** Null for a saved change that has nothing to undo; the toast then only confirms. */
  record: UndoRecord | null;
  /** Changed fields that undo leaves as they are. */
  notRestored: string[];
  error?: string;
};

type UndoInput = {
  title: string;
  record: UndoRecord | null;
  /** Overrides the verb, for example "Saved changes to" for an edit with no record. */
  verb?: string;
  notRestored?: string[];
};

type UndoContextValue = {
  /** Call when a completion starts. Returns a ticket that orders the completions. */
  begin: () => number;
  /** Shows the undo for a ticket unless a newer completion has already been shown. */
  report: (ticket: number, next: UndoInput) => void;
};

const UndoContext = createContext<UndoContextValue | null>(null);

/**
 * Holds the most recent completion so one undo can be offered. It is mounted
 * once in the Workbench shell, so it survives client navigation between Today,
 * Inbox, Tasks and other Workbench modules during the browser session. It is
 * cleared by undo, dismiss, a newer completion or a full page reload. Server
 * side undo history is deferred.
 */
export function WorkbenchUndoProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<PendingUndo | null>(null);
  const started = useRef(0);
  const shown = useRef(0);
  const begin = useCallback(() => {
    started.current += 1;
    return started.current;
  }, []);
  // Responses can arrive out of order, so a late older completion never replaces a newer one.
  const report = useCallback((ticket: number, next: UndoInput) => {
    if (ticket < shown.current) return;
    shown.current = ticket;
    setPending({
      id: ticket,
      title: next.title,
      record: next.record,
      verb:
        next.verb ??
        (next.record
          ? operationVerbs[next.record.operation]
          : "Saved changes to"),
      notRestored: next.notRestored ?? []
    });
  }, []);
  const dismiss = useCallback((id: number) => {
    setPending((current) => (current?.id === id ? null : current));
  }, []);
  const fail = useCallback((id: number, error: string) => {
    setPending((current) =>
      current?.id === id ? { ...current, error } : current
    );
  }, []);
  return (
    <UndoContext.Provider value={{ begin, report }}>
      {children}
      <UndoToast pending={pending} onDismiss={dismiss} onError={fail} />
    </UndoContext.Provider>
  );
}

/** Like useWorkbenchUndo, but null outside the Workbench shell (v4.0 pages). */
export function useOptionalWorkbenchUndo() {
  return useContext(UndoContext);
}

const operationVerbs: Record<UndoRecord["operation"], string> = {
  complete: "Completed",
  reopen: "Reopened",
  edit: "Saved changes to",
  plan: "Rescheduled"
};

export function useWorkbenchUndo() {
  const value = useContext(UndoContext);
  if (!value) throw new Error("useWorkbenchUndo needs WorkbenchUndoProvider.");
  return value;
}

function UndoToast({
  pending,
  onDismiss,
  onError
}: {
  pending: PendingUndo | null;
  onDismiss: (id: number) => void;
  onError: (id: number, message: string) => void;
}) {
  const [isPending, startTransition] = useTransition();
  const shown = useExitingValue(pending);
  if (!shown) return null;
  const exiting = pending === null;
  const { id, record } = shown;
  const copy = describeUndo(record, shown.notRestored);
  const undo = () =>
    startTransition(async () => {
      if (!record) return;
      const result = await undoTaskAction(record);
      if (result.ok) onDismiss(id);
      else onError(id, result.message);
    });
  return (
    <div
      role="status"
      aria-live="polite"
      data-layer-exempt
      className={`fixed inset-x-3 bottom-20 z-[60] mx-auto flex max-w-md items-center gap-3 rounded-xl border bg-card px-4 py-3 text-sm shadow-lg md:bottom-6 ${exiting ? "wb-toast-exit pointer-events-none" : "wb-toast-enter"}`}
      aria-hidden={exiting ? true : undefined}
      inert={exiting ? true : undefined}
    >
      <div className="min-w-0 flex-1">
        <p className="break-words">
          {shown.error ? (
            <span className="text-destructive">{shown.error}</span>
          ) : (
            <>
              {shown.verb} &ldquo;{shown.title}&rdquo;.
            </>
          )}
        </p>
        {!shown.error && (
          <p className="break-words text-xs text-muted-foreground">
            {copy.canUndo ? `Undo restores ${listLabels(copy.restores)}.` : ""}
            {copy.keeps.length > 0
              ? ` ${copy.canUndo ? "Not restored" : "Undo is not available for"}: ${listLabels(copy.keeps)}.`
              : ""}
          </p>
        )}
      </div>
      {copy.canUndo && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="min-h-11 md:min-h-9"
          onClick={undo}
          disabled={isPending}
        >
          Undo
        </Button>
      )}
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="min-h-11 md:min-h-9"
        onClick={() => onDismiss(id)}
      >
        Dismiss
      </Button>
    </div>
  );
}
