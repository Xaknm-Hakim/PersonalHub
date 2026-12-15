"use client";

import * as React from "react";
import Link from "next/link";
import { setBrainerPriorityAction } from "@/features/brainer/actions";
import { Button } from "@/components/ui/button";
import {
  analyseItem,
  isHiddenByAge,
  priorityForImportance,
  quadrantFlags,
  scoreText,
  urgencyText,
  type BrainerAnalysis,
  type BrainerItem,
  type Quadrant
} from "@/lib/brainer";
import { cn } from "@/lib/utils";

type Analysed = { item: BrainerItem; a: BrainerAnalysis };
type Undo = { item: BrainerItem; before: string; after: string };
type Toast = { message: string; undo?: Undo };

const quadrantOrder: Quadrant[] = ["do", "delegate", "schedule", "delete"];
const quadrantCell: Record<Quadrant, string> = {
  do: "col-start-2 row-start-2",
  delegate: "col-start-3 row-start-2",
  schedule: "col-start-2 row-start-3",
  delete: "col-start-3 row-start-3"
};
const quadrantTint: Record<Quadrant, string> = {
  do: "bg-primary/10",
  delegate: "bg-muted",
  schedule: "bg-accent/60",
  delete: "bg-muted/60"
};
const quadrantDescription: Record<Quadrant, string> = {
  do: "Urgent and important. Act today.",
  delegate: "Urgent, not important. Hand off or batch.",
  schedule: "Important, not urgent. Give it a time.",
  delete: "Neither. Drop it or archive it."
};
const priorityLabel: Record<string, string> = {
  urgent: "Urgent",
  high: "High",
  medium: "Medium",
  low: "Low"
};

const keyOf = (item: Pick<BrainerItem, "kind" | "id">) =>
  `${item.kind}:${item.id}`;
const sameItem = (a: BrainerItem, b: BrainerItem) => keyOf(a) === keyOf(b);

function byScore(x: Analysed, y: Analysed) {
  return (
    y.a.score - x.a.score ||
    (x.item.dueDate ?? "9999").localeCompare(y.item.dueDate ?? "9999")
  );
}

function dueText(item: BrainerItem) {
  if (!item.dueDate) return "No due date";
  const [year, month, day] = item.dueDate.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return `Due ${date.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })}`;
}

function quadrantAt(x: number, y: number): Quadrant | null {
  const el = document.elementFromPoint(x, y);
  const zone =
    el instanceof HTMLElement ? el.closest<HTMLElement>("[data-q]") : null;
  return (zone?.dataset.q as Quadrant | undefined) ?? null;
}

export function BrainerWorkspace({
  items: initialItems,
  today
}: {
  items: BrainerItem[];
  today: string;
}) {
  const [items, setItems] = React.useState(initialItems);
  React.useEffect(() => setItems(initialItems), [initialItems]);

  const [filter, setFilter] = React.useState<Quadrant | null>(null);
  const [selectedKey, setSelectedKey] = React.useState<string | null>(null);
  const [hoverKey, setHoverKey] = React.useState<string | null>(null);
  const [showOlder, setShowOlder] = React.useState(false);
  const [doneOpen, setDoneOpen] = React.useState(false);
  const [view, setView] = React.useState<"matrix" | "list">("matrix");
  const [toast, setToast] = React.useState<Toast | null>(null);
  const suppressClick = React.useRef(false);
  const dragRef = React.useRef<{
    item: BrainerItem;
    el: HTMLElement;
    x0: number;
    y0: number;
    active: boolean;
    ghost: HTMLElement | null;
    ox: number;
    oy: number;
  } | null>(null);
  const inspectorRef = React.useRef<HTMLHeadingElement>(null);

  const analysed: Analysed[] = React.useMemo(
    () => items.map((item) => ({ item, a: analyseItem(item, today) })),
    [items, today]
  );
  const selected =
    analysed.find(({ item }) => keyOf(item) === selectedKey) ?? null;

  // Shows the drag undo for six seconds, then clears it.
  React.useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(
      () => setToast(null),
      toast.undo ? 6000 : 4500
    );
    return () => window.clearTimeout(timer);
  }, [toast]);

  // Escape closes the inspector.
  React.useEffect(() => {
    if (!selectedKey) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSelectedKey(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedKey]);

  React.useEffect(() => {
    if (selectedKey) inspectorRef.current?.focus({ preventScroll: true });
  }, [selectedKey]);

  /** Optimistic priority write. Reverts and reports when the server refuses. */
  const applyPriority = React.useCallback(
    async (item: BrainerItem, priority: string, fromPriority: string) => {
      setItems((prev) =>
        prev.map((i) => (sameItem(i, item) ? { ...i, priority } : i))
      );
      const result = await setBrainerPriorityAction(
        item.kind,
        item.id,
        priority
      );
      if (!result.ok) {
        setItems((prev) =>
          prev.map((i) =>
            sameItem(i, item) ? { ...i, priority: fromPriority } : i
          )
        );
        setToast({ message: result.message });
        return false;
      }
      return true;
    },
    []
  );

  /** Drag rule: importance changes priority, urgency snaps back with a hint. */
  const dropOn = React.useCallback(
    async (item: BrainerItem, quadrant: Quadrant) => {
      const current = analyseItem(item, today);
      const target = quadrantFlags[quadrant];
      const messages: string[] = [];
      let undo: Undo | undefined;
      if (target.important !== current.important) {
        const next = priorityForImportance(target.important, current.bonus > 0);
        const ok = await applyPriority(item, next, item.priority);
        if (ok) {
          undo = { item, before: item.priority, after: next };
          messages.push(
            `Moved to ${target.label}. Priority is now ${priorityLabel[next]}.`
          );
        }
      }
      if (target.urgent !== current.urgent) {
        messages.push(
          "Urgency follows the due date. Change the due date in Tasks or Assignments to move it."
        );
      }
      if (messages.length) setToast({ message: messages.join(" "), undo });
    },
    [applyPriority, today]
  );

  // Pointer drag, shared by chips in the list and in the matrix.
  React.useEffect(() => {
    const clearTargets = () =>
      document
        .querySelectorAll("[data-q]")
        .forEach((el) => el.removeAttribute("data-drop-target"));

    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      if (!d.active) {
        if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 6) return;
        d.active = true;
        const r = d.el.getBoundingClientRect();
        const ghost = d.el.cloneNode(true) as HTMLElement;
        ghost.removeAttribute("data-drag");
        ghost.removeAttribute("data-key");
        ghost.setAttribute("aria-hidden", "true");
        ghost.className = `${ghost.className} pointer-events-none fixed left-0 top-0 z-50 shadow-lg`;
        ghost.style.width = `${r.width}px`;
        document.body.appendChild(ghost);
        d.ghost = ghost;
        d.ox = e.clientX - r.left;
        d.oy = e.clientY - r.top;
        d.el.classList.add("opacity-35");
      }
      if (d.ghost)
        d.ghost.style.transform = `translate(${e.clientX - d.ox}px, ${e.clientY - d.oy}px)`;
      const q = quadrantAt(e.clientX, e.clientY);
      document.querySelectorAll<HTMLElement>("[data-q]").forEach((el) => {
        if (el.dataset.q === q) el.setAttribute("data-drop-target", "");
        else el.removeAttribute("data-drop-target");
      });
    };

    const finish = (e: PointerEvent | null) => {
      const d = dragRef.current;
      dragRef.current = null;
      if (!d || !d.active) return;
      suppressClick.current = true;
      window.setTimeout(() => {
        suppressClick.current = false;
      }, 0);
      d.ghost?.remove();
      d.el.classList.remove("opacity-35");
      clearTargets();
      const q = e ? quadrantAt(e.clientX, e.clientY) : null;
      if (q) void dropOn(d.item, q);
    };

    const onUp = (e: PointerEvent) => finish(e);
    const onCancel = () => finish(null);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
    };
  }, [dropOn]);

  const select = (key: string) => {
    if (suppressClick.current) return;
    setSelectedKey(key);
  };

  const chip = ({ item, a }: Analysed, mode: "short" | "why") => {
    const key = keyOf(item);
    const open = item.status !== "done";
    const linked = hoverKey === key || selectedKey === key;
    const kindLabel = item.kind === "task" ? "Task" : "Assignment";
    return (
      <div
        key={key}
        role="button"
        tabIndex={0}
        data-key={key}
        data-drag={open ? "" : undefined}
        aria-label={`${item.title}. ${kindLabel}. ${open ? quadrantFlags[a.quadrant].label : "Done"}. Score ${a.score}.`}
        onClick={() => select(key)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setSelectedKey(key);
          }
        }}
        onPointerDown={(e) => {
          if (!open || e.button !== 0) return;
          dragRef.current = {
            item,
            el: e.currentTarget,
            x0: e.clientX,
            y0: e.clientY,
            active: false,
            ghost: null,
            ox: 0,
            oy: 0
          };
        }}
        onMouseEnter={() => setHoverKey(key)}
        onMouseLeave={() => setHoverKey((k) => (k === key ? null : k))}
        className={cn(
          "flex min-w-0 cursor-pointer flex-col gap-1 rounded-md border bg-card px-3 py-2 text-left transition-[background-color,box-shadow,opacity] duration-[var(--motion-fast)]",
          open && "touch-none",
          linked && "ring-2 ring-primary ring-offset-1 ring-offset-background",
          selectedKey === key && "bg-secondary"
        )}
      >
        <span className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>{kindLabel}</span>
          <span
            title={scoreText(item, a)}
            className="inline-grid h-5 min-w-6 place-items-center rounded-full border px-1.5 tabular-nums"
          >
            {a.score}
          </span>
        </span>
        <span className="break-words font-medium">{item.title}</span>
        <span className="text-sm text-muted-foreground">
          {open
            ? dueText(item)
            : `Completed ${item.completedDate ?? "earlier"}`}
          {open && a.urgent ? (
            <span className="ml-2 text-warning">Urgent</span>
          ) : null}
        </span>
        {mode === "why" ? (
          <span className="border-t border-dashed pt-1 text-sm text-muted-foreground">
            {scoreText(item, a)}. {a.important ? "Important" : "Not important"}.{" "}
            {urgencyText(a)}.
          </span>
        ) : null}
      </div>
    );
  };

  const openItems = analysed.filter(({ item }) => item.status !== "done");
  const inView = (x: Analysed) => !filter || x.a.quadrant === filter;
  const todo = openItems
    .filter((x) => x.item.status === "todo" && inView(x))
    .sort(byScore);
  const doing = openItems
    .filter((x) => x.item.status === "doing" && inView(x))
    .sort(byScore);
  const doneAll = analysed
    .filter(({ item }) => item.status === "done")
    .sort((x, y) =>
      (y.item.completedDate ?? "").localeCompare(x.item.completedDate ?? "")
    );
  const older = doneAll.filter(({ item }) => isHiddenByAge(item, today));
  const doneShown = showOlder
    ? doneAll
    : doneAll.filter(({ item }) => !isHiddenByAge(item, today));

  const emptyFor = filter ? " in this quadrant" : "";

  return (
    <div className="relative">
      <div
        className="mb-4 flex items-center justify-end gap-2 lg:hidden"
        role="group"
        aria-label="Show"
      >
        <Button
          type="button"
          size="sm"
          variant={view === "matrix" ? "default" : "outline"}
          aria-pressed={view === "matrix"}
          onClick={() => setView("matrix")}
        >
          Matrix
        </Button>
        <Button
          type="button"
          size="sm"
          variant={view === "list" ? "default" : "outline"}
          aria-pressed={view === "list"}
          onClick={() => setView("list")}
        >
          List
        </Button>
      </div>

      <p className="mb-5 max-w-3xl rounded-md border-l-2 border-primary bg-card px-4 py-3 text-sm text-muted-foreground">
        <span className="font-medium text-foreground">Score</span> is priority
        (High 3, Medium 2, Low 1, Urgent 3), plus 1 for an assignment or a task
        tagged PPD.{" "}
        <span className="font-medium text-foreground">Important</span> is a
        score of 3 or more.{" "}
        <span className="font-medium text-foreground">Urgent</span> is overdue,
        or due today, tomorrow or the day after. No due date means not urgent.
        Dragging changes priority only.
      </p>

      <div className="grid gap-8 lg:grid-cols-2 lg:items-start">
        <section
          aria-label="Eisenhower matrix"
          className={cn(view === "list" && "hidden", "lg:block")}
        >
          <div className="relative grid grid-cols-[72px_minmax(0,1fr)_minmax(0,1fr)] grid-rows-[auto_minmax(230px,1fr)_minmax(230px,1fr)] gap-2.5">
            <div
              aria-hidden="true"
              className="col-span-2 col-start-2 row-start-1 grid grid-cols-2 pb-1 text-center text-xs text-muted-foreground"
            >
              <span>Important</span>
              <span>Not important</span>
            </div>
            <div
              aria-hidden="true"
              className="col-start-1 row-span-2 row-start-2 grid grid-rows-2 text-xs text-muted-foreground"
            >
              <span className="pt-3">Urgent</span>
              <span className="pt-3">Not urgent</span>
            </div>
            {quadrantOrder.map((q) => {
              const list = openItems
                .filter((x) => x.a.quadrant === q)
                .sort(byScore);
              const active = filter === q;
              return (
                <section
                  key={q}
                  data-q={q}
                  aria-labelledby={`quadrant-${q}`}
                  className={cn(
                    "flex min-w-0 flex-col gap-2.5 rounded-lg border p-3 transition-[box-shadow,outline-color] duration-[var(--motion-base)] data-[drop-target]:outline data-[drop-target]:outline-2 data-[drop-target]:-outline-offset-4 data-[drop-target]:outline-primary",
                    quadrantTint[q],
                    quadrantCell[q],
                    active && "ring-2 ring-inset ring-primary"
                  )}
                >
                  <button
                    id={`quadrant-${q}`}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setFilter(active ? null : q)}
                    className="flex items-baseline justify-between gap-2 rounded text-left"
                  >
                    <span className="font-display text-lg font-medium">
                      {quadrantFlags[q].label}
                    </span>
                    <span className="text-sm tabular-nums text-muted-foreground">
                      {list.length}
                    </span>
                  </button>
                  <p className="-mt-1 text-sm text-muted-foreground">
                    {quadrantDescription[q]}
                  </p>
                  <div className="flex max-h-[18rem] flex-col gap-2 overflow-y-auto overscroll-contain pr-1">
                    {list.length ? (
                      list.map((x) => chip(x, "short"))
                    ) : (
                      <p className="text-sm text-muted-foreground">
                        Nothing here yet. Drag an item in to change its
                        importance.
                      </p>
                    )}
                  </div>
                </section>
              );
            })}
            {/* Thin cross between the four quadrants. */}
            <div
              aria-hidden="true"
              className="pointer-events-none relative col-start-2 col-end-4 row-start-2 row-end-4"
            >
              <span className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-muted-foreground/50" />
              <span className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-muted-foreground/50" />
            </div>
          </div>
        </section>

        <section
          aria-label="Tasks and assignments"
          className={cn(view === "matrix" && "hidden", "lg:block")}
        >
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-display text-xl font-medium">Open and done</h2>
            <p className="text-sm text-muted-foreground">
              {filter ? (
                <>
                  Showing {quadrantFlags[filter].label}.{" "}
                  <button
                    type="button"
                    className="underline underline-offset-4"
                    onClick={() => setFilter(null)}
                  >
                    Clear filter
                  </button>
                </>
              ) : (
                "Showing all open items"
              )}
            </p>
          </div>

          <div className="mt-5">
            <h3 className="mb-2 flex items-baseline gap-2 font-display text-lg font-medium">
              Todo{" "}
              <span className="font-sans text-sm text-muted-foreground">
                {todo.length}
              </span>
            </h3>
            <div className="flex flex-col gap-2">
              {todo.length ? (
                todo.map((x) => chip(x, "why"))
              ) : (
                <p className="text-sm text-muted-foreground">
                  Nothing in Todo{emptyFor}.
                </p>
              )}
            </div>
          </div>
          <div className="mt-5">
            <h3 className="mb-2 flex items-baseline gap-2 font-display text-lg font-medium">
              Doing{" "}
              <span className="font-sans text-sm text-muted-foreground">
                {doing.length}
              </span>
            </h3>
            <div className="flex flex-col gap-2">
              {doing.length ? (
                doing.map((x) => chip(x, "why"))
              ) : (
                <p className="text-sm text-muted-foreground">
                  Nothing in Doing{emptyFor}.
                </p>
              )}
            </div>
          </div>

          {!filter ? (
            <div className="mt-5">
              <button
                type="button"
                aria-expanded={doneOpen}
                aria-controls="brainer-done"
                onClick={() => setDoneOpen((v) => !v)}
                className="mb-2 flex items-baseline gap-2 font-display text-lg font-medium"
              >
                Done{" "}
                <span className="font-sans text-sm text-muted-foreground">
                  {doneShown.length}
                </span>
              </button>
              {doneOpen ? (
                <div id="brainer-done" className="flex flex-col gap-2">
                  {doneShown.length ? (
                    doneShown.map((x) => chip(x, "why"))
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      Nothing done yet.
                    </p>
                  )}
                  {older.length ? (
                    <div className="flex flex-wrap items-baseline gap-3 text-sm text-muted-foreground">
                      <span>
                        {showOlder
                          ? "Older items are shown."
                          : `${older.length} ${older.length === 1 ? "item" : "items"} completed more than 14 days ago ${older.length === 1 ? "is" : "are"} hidden.`}
                      </span>
                      <button
                        type="button"
                        aria-pressed={showOlder}
                        onClick={() => setShowOlder((v) => !v)}
                        className="text-primary underline underline-offset-4"
                      >
                        {showOlder ? "Hide older items" : "Show older"}
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </section>
      </div>

      <aside
        aria-label="Item details"
        aria-hidden={!selected}
        inert={!selected}
        className={cn(
          "fixed inset-y-0 right-0 z-30 w-full max-w-[400px] overflow-auto border-l bg-card p-6 shadow-lg transition-transform duration-[var(--motion-enter)] ease-out",
          selected ? "translate-x-0" : "translate-x-full"
        )}
      >
        {selected ? (
          <Inspector
            analysed={selected}
            headingRef={inspectorRef}
            onClose={() => setSelectedKey(null)}
            onPriority={(priority) => {
              const before = selected.item.priority;
              void applyPriority(selected.item, priority, before).then((ok) => {
                if (ok)
                  setToast({
                    message: `Priority is now ${priorityLabel[priority]}.`
                  });
              });
            }}
            onImportance={(important) => {
              const next = priorityForImportance(
                important,
                selected.a.bonus > 0
              );
              if (important === selected.a.important) return;
              void applyPriority(
                selected.item,
                next,
                selected.item.priority
              ).then((ok) => {
                if (ok)
                  setToast({
                    message: `Priority is now ${priorityLabel[next]}.`
                  });
              });
            }}
          />
        ) : null}
      </aside>

      <div
        role="status"
        aria-live="polite"
        className={cn(
          "fixed bottom-5 left-1/2 z-40 flex max-w-[min(560px,calc(100vw-2rem))] -translate-x-1/2 items-center gap-4 rounded-lg bg-foreground px-4 py-2.5 text-sm text-background shadow-lg transition-[opacity,transform] duration-[var(--motion-base)]",
          toast ? "opacity-100" : "pointer-events-none translate-y-2 opacity-0"
        )}
      >
        <span>{toast?.message}</span>
        {toast?.undo ? (
          <button
            type="button"
            className="underline underline-offset-4"
            onClick={() => {
              const undo = toast.undo;
              if (!undo) return;
              setToast(null);
              void applyPriority(undo.item, undo.before, undo.after);
            }}
          >
            Undo
          </button>
        ) : null}
      </div>
    </div>
  );
}

function Inspector({
  analysed,
  headingRef,
  onClose,
  onPriority,
  onImportance
}: {
  analysed: Analysed;
  headingRef: React.RefObject<HTMLHeadingElement | null>;
  onClose: () => void;
  onPriority: (priority: string) => void;
  onImportance: (important: boolean) => void;
}) {
  const { item, a } = analysed;
  const open = item.status !== "done";
  const editHref =
    item.kind === "task"
      ? `/tasks?edit=${item.id}`
      : `/assignments?edit=${item.id}`;
  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center justify-between">
        <span className="text-sm text-muted-foreground">
          {item.kind === "task" ? "Task" : "Assignment"}
        </span>
        <Button type="button" variant="outline" size="sm" onClick={onClose}>
          Close
        </Button>
      </div>
      <h2
        ref={headingRef}
        tabIndex={-1}
        className="font-display text-2xl font-medium outline-none"
      >
        {item.title}
      </h2>
      <label className="flex flex-col gap-1 text-sm text-muted-foreground">
        Priority
        <select
          value={item.priority}
          disabled={!open}
          onChange={(e) => onPriority(e.target.value)}
          className="rounded-md border border-input bg-background px-2.5 py-2 text-foreground"
        >
          {Object.entries(priorityLabel).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!open || a.important}
          onClick={() => onImportance(true)}
        >
          Mark important
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!open || !a.important}
          onClick={() => onImportance(false)}
        >
          Mark not important
        </Button>
      </div>
      <div className="border-t pt-4">
        <h3 className="mb-3 font-display text-lg font-medium">
          How it is placed
        </h3>
        <dl className="grid grid-cols-[110px_1fr] gap-x-3 gap-y-2 text-sm">
          <dt className="text-muted-foreground">Score</dt>
          <dd>{scoreText(item, a)}</dd>
          <dt className="text-muted-foreground">Importance</dt>
          <dd>
            {a.important
              ? "Important, score 3 or more"
              : "Not important, score below 3"}
          </dd>
          <dt className="text-muted-foreground">Urgency</dt>
          <dd>{urgencyText(a)}</dd>
          <dt className="text-muted-foreground">Quadrant</dt>
          <dd>
            {open
              ? quadrantFlags[a.quadrant].label
              : "Not placed, already done"}
          </dd>
        </dl>
        <p className="mt-3 text-sm text-muted-foreground">
          Dragging changes priority only. Urgency comes from the due date, and
          status never moves an item.
        </p>
      </div>
      <Link
        href={editHref}
        className="text-sm text-primary underline underline-offset-4"
      >
        Edit status, dates and tags in{" "}
        {item.kind === "task" ? "Tasks" : "Assignments"}
      </Link>
    </div>
  );
}
