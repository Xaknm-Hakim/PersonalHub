"use client";

import * as React from "react";
import Link from "next/link";
import { X } from "lucide-react";
import {
  captureProjectsAction,
  globalCaptureAction,
  type CaptureProject
} from "@/app/capture/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import {
  captureDefaultsFor,
  draftFromDefaults,
  draftIsDirty,
  emptyDraft,
  validateDraft,
  type CaptureDefaults,
  type CaptureDraft
} from "@/lib/capture-context";
import { priorities } from "@/lib/domain/status";
import { trapTab } from "@/lib/focus-trap";
import { layerIds, layers } from "@/lib/layer-stack";
import { cn } from "@/lib/utils";

/** Dispatched by the shell's Capture controls, the palette and the "c" key. */
export const openCaptureEvent = "personalhub:open-capture";

/**
 * Opens the overlay. `opener` is the control focus returns to on close; the
 * palette passes its own opener because it closes just before capture opens.
 */
export function requestCapture(opener?: HTMLElement | null) {
  window.dispatchEvent(
    new CustomEvent<{ opener: HTMLElement | null }>(openCaptureEvent, {
      detail: { opener: opener ?? null }
    })
  );
}

type Confirmation = { id: string; message: string; inbox: boolean };

const fieldLabel = "mb-1 block text-xs font-medium text-muted-foreground";

/**
 * Global task capture: a desktop dialog and a mobile bottom sheet, mounted once
 * in the Workbench shell. It is an overlay, so the page behind it keeps its
 * workspace, selection, filters and scroll position. Title comes first; the
 * planned date, deadline, priority and project are optional. Whatever is typed
 * survives a failed submission and an accidental close; it is cleared only
 * after the server accepts the task.
 */
export function CaptureOverlay() {
  const dialogRef = React.useRef<HTMLDialogElement>(null);
  const titleRef = React.useRef<HTMLInputElement>(null);
  const openerRef = React.useRef<HTMLElement | null>(null);
  const submittingRef = React.useRef(false);
  const [open, setOpen] = React.useState(false);
  const [defaults, setDefaults] = React.useState<CaptureDefaults>({
    reasons: {}
  });
  const [draft, setDraft] = React.useState<CaptureDraft>(emptyDraft);
  const [restored, setRestored] = React.useState(false);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [message, setMessage] = React.useState("");
  const [pending, setPending] = React.useState(false);
  const [projects, setProjects] = React.useState<CaptureProject[]>([]);
  const [projectsState, setProjectsState] = React.useState<
    "idle" | "loading" | "error"
  >("idle");
  const [confirmation, setConfirmation] = React.useState<Confirmation | null>(
    null
  );
  const draftRef = React.useRef(draft);
  draftRef.current = draft;

  const loadProjects = React.useCallback((ensureId?: string) => {
    setProjectsState("loading");
    captureProjectsAction(ensureId).then(
      (rows) => {
        setProjects(rows);
        setProjectsState("idle");
      },
      () => setProjectsState("error")
    );
  }, []);

  const openCapture = React.useCallback(
    (event?: Event) => {
      // Another modal owns the screen; capture opens from a clear page only.
      if (document.querySelector("dialog[open]")) return;
      const given = (event as CustomEvent<{ opener: HTMLElement | null }>)
        ?.detail?.opener;
      openerRef.current =
        given ??
        (document.activeElement instanceof HTMLElement &&
        document.activeElement !== document.body
          ? document.activeElement
          : null);
      const found = captureDefaultsFor(
        window.location.pathname,
        new URLSearchParams(window.location.search)
      );
      const current = draftRef.current;
      const base = draftFromDefaults({ reasons: {} });
      if (draftIsDirty(current, base)) {
        // Keep what was typed before an accidental close, even with no title yet.
        setRestored(true);
        setDefaults({ reasons: {} });
      } else {
        setRestored(false);
        setDefaults(found);
        setDraft(draftFromDefaults(found));
      }
      setErrors({});
      setMessage("");
      setOpen(true);
      loadProjects(found.projectId);
    },
    [loadProjects]
  );

  React.useEffect(() => {
    window.addEventListener(openCaptureEvent, openCapture);
    return () => window.removeEventListener(openCaptureEvent, openCapture);
  }, [openCapture]);

  React.useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      requestAnimationFrame(() => titleRef.current?.focus());
    }
    if (!open && dialog.open) dialog.close();
  }, [open]);

  React.useEffect(() => {
    if (!open) return;
    return layers.push(layerIds.capture);
  }, [open]);

  // Dismissing the confirmation after a few seconds; assistive technology has
  // already heard it through the live region.
  React.useEffect(() => {
    if (!confirmation) return;
    const timer = window.setTimeout(() => setConfirmation(null), 6000);
    return () => window.clearTimeout(timer);
  }, [confirmation]);

  const onCancel = (event: React.SyntheticEvent) => {
    // A request in flight keeps the dialog open: its result decides what happens to the draft.
    if (submittingRef.current || !layers.ownsEscape(layerIds.capture))
      event.preventDefault();
  };

  const onClose = () => {
    setOpen(false);
    layers.remove(layerIds.capture);
    const opener = openerRef.current;
    openerRef.current = null;
    if (opener && opener.isConnected) opener.focus();
    else document.getElementById("main")?.focus();
  };

  const set = (patch: Partial<CaptureDraft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setErrors((current) => {
      const next = { ...current };
      for (const key of Object.keys(patch)) delete next[key];
      return next;
    });
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    // Enter held down, a double click and a second tap all land here while the
    // first request is still running.
    if (submittingRef.current) return;
    const found = validateDraft(draft);
    if (Object.keys(found).length) {
      setErrors(found);
      setMessage("Fix the highlighted fields.");
      return;
    }
    submittingRef.current = true;
    setPending(true);
    setMessage("");
    const submitted = draft;
    try {
      const form = new FormData();
      for (const [key, value] of Object.entries(submitted))
        form.set(key, value);
      const result = await globalCaptureAction(form);
      if (result.ok) {
        // Clear only what was submitted: anything typed while the request ran stays.
        setDraft((current) =>
          Object.keys(submitted).every(
            (key) =>
              current[key as keyof CaptureDraft] ===
              submitted[key as keyof CaptureDraft]
          )
            ? emptyDraft
            : current
        );
        setRestored(false);
        setErrors({});
        setConfirmation({
          id: result.resultId,
          message: `${result.message}`,
          inbox: result.landing === "inbox"
        });
        setOpen(false);
      } else {
        setErrors(result.fields);
        setMessage(result.message);
      }
    } catch {
      setMessage(
        "Could not reach the server. Your entries are kept. Try again."
      );
    } finally {
      submittingRef.current = false;
      setPending(false);
    }
  };

  const startOver = () => {
    setDraft(emptyDraft);
    setRestored(false);
    setErrors({});
    setMessage("");
    titleRef.current?.focus();
  };

  const reasonText = (
    field: "startDate" | "dueDate" | "projectId",
    value: string
  ) =>
    defaults.reasons[field] && value === defaults[field]
      ? `Suggested from ${defaults.reasons[field]}. Clear it to leave this unset.`
      : null;

  return (
    <>
      <div role="status" aria-live="polite" className="sr-only">
        {confirmation ? `${confirmation.message}` : ""}
      </div>
      {confirmation ? (
        <div
          data-capture-confirmation
          aria-hidden="true"
          className="fixed inset-x-3 top-16 z-[60] mx-auto flex max-w-sm items-center gap-3 rounded-xl border bg-card px-4 py-3 text-sm shadow-lg [animation:wb-fade_var(--motion-base)_ease-out]"
        >
          <p className="min-w-0 flex-1 break-words">{confirmation.message}</p>
          {confirmation.inbox ? (
            <Link
              href="/inbox"
              tabIndex={-1}
              className="shrink-0 font-medium text-primary hover:underline"
            >
              Open Inbox
            </Link>
          ) : null}
        </div>
      ) : null}
      <dialog
        ref={dialogRef}
        aria-labelledby="capture-title"
        data-capture-overlay
        onCancel={onCancel}
        onClose={onClose}
        onKeyDown={(event) => trapTab(event.nativeEvent, event.currentTarget)}
        onClick={(event) => {
          if (event.target === event.currentTarget && !submittingRef.current)
            dialogRef.current?.close();
        }}
        className={cn(
          "fixed inset-x-0 bottom-0 top-auto m-0 w-full max-w-none rounded-t-2xl border-x-0 border-b-0 border-t bg-card p-0 text-card-foreground shadow-lg backdrop:bg-foreground/30",
          "[animation:wb-sheet_var(--motion-enter)_ease-out]",
          "sm:inset-0 sm:m-auto sm:h-fit sm:w-[min(92vw,30rem)] sm:rounded-xl sm:border sm:[animation:wb-pop_var(--motion-enter)_ease-out]"
        )}
      >
        <form
          onSubmit={submit}
          noValidate
          aria-busy={pending}
          className="max-h-[88vh] overflow-y-auto p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2
                id="capture-title"
                className="font-display text-lg font-medium"
              >
                Capture a task
              </h2>
              <p className="text-xs text-muted-foreground">
                Title first. With no date it goes to your Inbox.
              </p>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Close capture"
              title="Close (Escape)"
              disabled={pending}
              onClick={() => dialogRef.current?.close()}
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>

          {restored ? (
            <p className="mt-3 flex items-center justify-between gap-2 rounded-md bg-muted px-3 py-2 text-xs">
              <span>Your earlier draft is back.</span>
              <button
                type="button"
                onClick={startOver}
                className="font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Start over
              </button>
            </p>
          ) : null}

          <div className="mt-4">
            <label htmlFor="capture-title-input" className={fieldLabel}>
              Title
            </label>
            <Input
              id="capture-title-input"
              ref={titleRef}
              name="title"
              value={draft.title}
              onChange={(event) => set({ title: event.target.value })}
              placeholder="What needs doing?"
              autoComplete="off"
              maxLength={400}
              aria-invalid={errors.title ? true : undefined}
              aria-describedby={
                errors.title ? "capture-title-error" : undefined
              }
            />
            {errors.title ? (
              <p
                id="capture-title-error"
                className="mt-1 text-xs text-destructive"
              >
                {errors.title}
              </p>
            ) : null}
          </div>

          <div className="mt-3 grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="capture-start" className={fieldLabel}>
                Planned date
              </label>
              <Input
                id="capture-start"
                name="startDate"
                type="date"
                value={draft.startDate}
                onChange={(event) => set({ startDate: event.target.value })}
                aria-invalid={errors.startDate ? true : undefined}
                aria-describedby="capture-start-note"
              />
              <p
                id="capture-start-note"
                className="mt-1 text-xs text-muted-foreground"
              >
                {errors.startDate ? (
                  <span className="text-destructive">{errors.startDate}</span>
                ) : (
                  (reasonText("startDate", draft.startDate) ?? "Optional.")
                )}
              </p>
            </div>
            <div>
              <label htmlFor="capture-due" className={fieldLabel}>
                Deadline
              </label>
              <Input
                id="capture-due"
                name="dueDate"
                type="date"
                value={draft.dueDate}
                onChange={(event) => set({ dueDate: event.target.value })}
                aria-invalid={errors.dueDate ? true : undefined}
                aria-describedby="capture-due-note"
              />
              <p
                id="capture-due-note"
                className="mt-1 text-xs text-muted-foreground"
              >
                {errors.dueDate ? (
                  <span className="text-destructive">{errors.dueDate}</span>
                ) : (
                  (reasonText("dueDate", draft.dueDate) ?? "Optional.")
                )}
              </p>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="capture-priority" className={fieldLabel}>
                Priority
              </label>
              <Select
                id="capture-priority"
                name="priority"
                value={draft.priority}
                onChange={(event) => set({ priority: event.target.value })}
              >
                {priorities.map((value) => (
                  <option key={value} value={value}>
                    {value.charAt(0).toUpperCase() + value.slice(1)}
                  </option>
                ))}
              </Select>
            </div>
            <div className="min-w-0">
              <label htmlFor="capture-project" className={fieldLabel}>
                Project
              </label>
              <Select
                id="capture-project"
                name="projectId"
                value={draft.projectId}
                onChange={(event) => set({ projectId: event.target.value })}
                aria-describedby="capture-project-note"
              >
                <option value="">No project</option>
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.title}
                  </option>
                ))}
                {draft.projectId &&
                !projects.some((p) => p.id === draft.projectId) ? (
                  <option value={draft.projectId}>Selected project</option>
                ) : null}
              </Select>
              <p
                id="capture-project-note"
                className="mt-1 text-xs text-muted-foreground"
              >
                {errors.projectId ? (
                  <span className="text-destructive">{errors.projectId}</span>
                ) : projectsState === "loading" ? (
                  "Loading projects…"
                ) : projectsState === "error" ? (
                  "Projects could not load. You can still capture."
                ) : (
                  (reasonText("projectId", draft.projectId) ?? "Optional.")
                )}
              </p>
            </div>
          </div>

          {message ? (
            <p
              role="alert"
              className="mt-3 rounded-md border border-destructive/40 px-3 py-2 text-sm text-destructive"
            >
              {message}
            </p>
          ) : null}

          <div className="mt-4 flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              disabled={pending}
              onClick={() => dialogRef.current?.close()}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={pending} aria-disabled={pending}>
              {pending ? "Adding…" : "Add task"}
            </Button>
          </div>
        </form>
      </dialog>
    </>
  );
}
