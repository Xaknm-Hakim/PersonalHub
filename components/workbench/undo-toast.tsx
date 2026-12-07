"use client";

import {
  createContext,
  useCallback,
  useContext,
  useState,
  useTransition,
  type ReactNode
} from "react";
import { undoTaskAction } from "@/app/tasks/actions";
import { Button } from "@/components/ui/button";
import type { UndoRecord } from "@/lib/undo";

type PendingUndo = { title: string; record: UndoRecord; error?: string };

type UndoContextValue = {
  report: (pending: { title: string; record: UndoRecord }) => void;
};

const UndoContext = createContext<UndoContextValue | null>(null);

/**
 * Holds the most recent completion so the toast can offer one undo. The state
 * lives in the browser only: it is cleared by undo, dismiss, a newer completion
 * or leaving the page. Server-side undo history is deferred.
 */
export function WorkbenchUndoProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<PendingUndo | null>(null);
  const report = useCallback(
    (next: { title: string; record: UndoRecord }) => setPending(next),
    []
  );
  return (
    <UndoContext.Provider value={{ report }}>
      {children}
      <UndoToast
        pending={pending}
        onDismiss={() => setPending(null)}
        onError={(error) =>
          setPending((current) => (current ? { ...current, error } : current))
        }
      />
    </UndoContext.Provider>
  );
}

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
  onDismiss: () => void;
  onError: (message: string) => void;
}) {
  const [isPending, startTransition] = useTransition();
  if (!pending) return null;
  const undo = () =>
    startTransition(async () => {
      const result = await undoTaskAction(pending.record);
      if (result.ok) onDismiss();
      else onError(result.message);
    });
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-x-3 bottom-20 z-40 mx-auto flex max-w-md items-center gap-3 rounded-xl border bg-card px-4 py-3 text-sm shadow-lg md:bottom-6"
    >
      <p className="min-w-0 flex-1 truncate">
        {pending.error ? (
          <span className="text-destructive">{pending.error}</span>
        ) : (
          <>Completed &ldquo;{pending.title}&rdquo;.</>
        )}
      </p>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={undo}
        disabled={isPending}
      >
        Undo
      </Button>
      <Button type="button" size="sm" variant="ghost" onClick={onDismiss}>
        Dismiss
      </Button>
    </div>
  );
}
