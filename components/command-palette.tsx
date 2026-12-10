"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Command, Search } from "lucide-react";
import { planTaskAction } from "@/app/planning/actions";
import { searchWorkspaceAction } from "@/app/search/actions";
import { completeTaskWithUndoAction } from "@/app/tasks/actions";
import { Button } from "@/components/ui/button";
import { openSectionEvent } from "@/components/mobile-sections";
import { requestCapture } from "@/components/workbench/capture-overlay";
import { useOptionalWorkbenchUndo } from "@/components/workbench/undo-toast";
import { trapTab } from "@/lib/focus-trap";
import { layerIds, layers } from "@/lib/layer-stack";
import {
  MIN_QUERY_LENGTH,
  nextActionIndex,
  normalizeSearchQuery,
  noteInspectorHref,
  searchActionLabels,
  searchTypeLabels,
  type SearchAction,
  type SearchHit
} from "@/lib/search";
import { readPreference, writePreference } from "@/lib/browser-storage";
import { captureHref } from "@/lib/navigation";
import {
  filterCommands,
  findTasksCommand,
  isPaletteShortcut,
  paletteCommands,
  shouldRunSingleKey,
  singleKeyDestination,
  singleKeyPreferenceKey,
  workbenchPaletteCommands,
  workbenchSingleKey,
  type PaletteCommand,
  type TargetLike
} from "@/lib/shortcuts";
import { cn } from "@/lib/utils";

const mainId = "main";
const captureFieldId = "quick-title";
const tasksPath = "/tasks";
type Item =
  | { kind: "command"; command: PaletteCommand }
  | { kind: "result"; hit: SearchHit };

type SearchState =
  | { status: "idle" }
  | { status: "loading"; query: string }
  | { status: "error"; query: string; message: string }
  | { status: "ok"; query: string; results: SearchHit[]; today: string };

const searchDelayMs = 180;

/** Dispatched by the shell's trigger button to open the palette. */
export const openPaletteEvent = "personalhub:open-palette";

function isMacPlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  return /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent);
}

function targetLike(target: EventTarget | null): TargetLike {
  if (!(target instanceof HTMLElement)) return null;
  return {
    tagName: target.tagName,
    type: target instanceof HTMLInputElement ? target.type : undefined,
    isContentEditable: target.isContentEditable
  };
}

/** Moves focus to an element that a navigation may not have rendered yet. */
function focusWhenPresent(id: string, frames = 30) {
  const attempt = (left: number) => {
    const element = document.getElementById(id);
    if (element) {
      element.focus();
      return;
    }
    if (left > 0) requestAnimationFrame(() => attempt(left - 1));
  };
  requestAnimationFrame(() => attempt(frames));
}

/** Any other open dialog (the mobile More sheet, the palette itself) owns the keyboard. */
function anotherDialogIsOpen(): boolean {
  return document.querySelector("dialog[open]") !== null;
}

/**
 * Capture on Tasks happens in place: the page keeps its query and open editor,
 * and the mobile capture panel opens through the existing section event.
 */
function captureInPlace() {
  window.dispatchEvent(
    new CustomEvent(openSectionEvent, { detail: "capture" })
  );
  focusWhenPresent(captureFieldId);
}

/**
 * Shell trigger for the palette. "row" shows a labelled sidebar row; "icon" is
 * the compact form. Focus returns to the trigger when the palette closes.
 */
export function PaletteTrigger({
  variant,
  className
}: {
  variant: "row" | "icon" | "search";
  className?: string;
}) {
  const open = () => window.dispatchEvent(new Event(openPaletteEvent));
  if (variant === "icon") {
    return (
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label="Open command palette"
        title="Open command palette (Cmd K or Ctrl K)"
        onClick={open}
        className={className}
      >
        <Command className="h-4 w-4" aria-hidden="true" />
      </Button>
    );
  }
  if (variant === "search") {
    return (
      <button
        type="button"
        onClick={open}
        title="Open command palette (Cmd K or Ctrl K)"
        className={cn(
          "flex min-h-11 w-full items-center gap-2 rounded-md border px-3 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          className
        )}
      >
        <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="truncate">Search or run a command</span>
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={open}
      title="Open command palette (Cmd K or Ctrl K)"
      className={cn(
        "flex w-full items-center gap-2 rounded-md border px-3 py-2 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        className
      )}
    >
      <Command className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>Commands</span>
    </button>
  );
}

/**
 * Command palette (Cmd+K on macOS, Ctrl+K elsewhere) and optional single-key
 * navigation. It lists commands only. Task search goes through the Tasks
 * page's existing ?q= filter.
 */
export function CommandPalette({
  workbench = false
}: {
  /** The Workbench palette adds workspace search, contextual actions and global capture. */
  workbench?: boolean;
} = {}) {
  const router = useRouter();
  const undo = useOptionalWorkbenchUndo();
  const dialogRef = React.useRef<HTMLDialogElement>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const openerRef = React.useRef<HTMLElement | null>(null);
  const pendingFocusRef = React.useRef<string | null>(null);
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [active, setActive] = React.useState(0);
  // Whether the latest pointer press on a result was a touch, so a tap selects first.
  const touchPointer = React.useRef(false);
  const [singleKeyOn, setSingleKeyOn] = React.useState(false);
  const [isMac, setIsMac] = React.useState(false);
  const [announcement, setAnnouncement] = React.useState("");
  const [search, setSearch] = React.useState<SearchState>({ status: "idle" });
  const [actionIndex, setActionIndex] = React.useState(-1);
  const [working, setWorking] = React.useState(false);
  const [actionError, setActionError] = React.useState("");
  const searchSeq = React.useRef(0);
  const [retry, setRetry] = React.useState(0);

  React.useEffect(() => {
    setIsMac(isMacPlatform());
    setSingleKeyOn(readPreference(singleKeyPreferenceKey) === "on");
  }, []);

  const items = React.useMemo<Item[]>(() => {
    const base = workbench
      ? workbenchPaletteCommands(singleKeyOn)
      : paletteCommands(singleKeyOn);
    const list: Item[] = filterCommands(base, query).map((command) => ({
      kind: "command",
      command
    }));
    if (workbench && search.status === "ok")
      for (const hit of search.results) list.push({ kind: "result", hit });
    const find = findTasksCommand(query);
    if (find) list.push({ kind: "command", command: find });
    return list;
  }, [query, singleKeyOn, workbench, search]);

  const activeIndex = Math.min(active, Math.max(items.length - 1, 0));
  const activeItem = items[activeIndex];
  const activeActions: SearchAction[] =
    activeItem?.kind === "result" ? activeItem.hit.actions : [];

  // Debounced, bounded server search. A response for an older query is dropped.
  React.useEffect(() => {
    if (!workbench || !open) return;
    const normalized = normalizeSearchQuery(query);
    searchSeq.current += 1;
    const seq = searchSeq.current;
    if (!normalized) {
      setSearch({ status: "idle" });
      return;
    }
    setSearch({ status: "loading", query: normalized });
    const timer = window.setTimeout(() => {
      searchWorkspaceAction(normalized).then(
        (response) => {
          if (seq !== searchSeq.current) return;
          if (response.ok) {
            setSearch({
              status: "ok",
              query: normalized,
              results: response.results,
              today: response.today
            });
            setAnnouncement(
              response.results.length
                ? `${response.results.length} results for ${normalized}.`
                : `No results for ${normalized}.`
            );
          } else {
            setSearch({
              status: "error",
              query: normalized,
              message: response.message
            });
          }
        },
        () => {
          if (seq !== searchSeq.current) return;
          setSearch({
            status: "error",
            query: normalized,
            message: "Search failed. Check your connection and try again."
          });
        }
      );
    }, searchDelayMs);
    return () => window.clearTimeout(timer);
  }, [query, open, workbench, retry]);

  React.useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  React.useEffect(() => {
    if (open) requestAnimationFrame(() => inputRef.current?.focus());
  }, [open]);

  // Keep the selected command visible while arrow keys move through a long list.
  React.useEffect(() => {
    if (!open) return;
    document
      .getElementById(`command-option-${activeIndex}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open, items.length]);

  // The palette is a layer, so Escape closes it only while it is the top one.
  React.useEffect(() => {
    if (!open || !workbench) return;
    return layers.push(layerIds.palette);
  }, [open, workbench]);

  const openPalette = React.useCallback(() => {
    openerRef.current =
      document.activeElement instanceof HTMLElement &&
      document.activeElement !== document.body
        ? document.activeElement
        : null;
    setQuery("");
    setActive(0);
    setActionIndex(-1);
    setActionError("");
    setSearch({ status: "idle" });
    setOpen(true);
  }, []);

  const onCancel = (event: React.SyntheticEvent) => {
    if (workbench && !layers.ownsEscape(layerIds.palette))
      event.preventDefault();
  };

  const handleClose = () => {
    setOpen(false);
    layers.remove(layerIds.palette);
    const opener = openerRef.current;
    openerRef.current = null;
    if (opener && opener.isConnected) {
      opener.focus();
    } else {
      document.getElementById(mainId)?.focus();
    }
    const pending = pendingFocusRef.current;
    pendingFocusRef.current = null;
    if (pending) focusWhenPresent(pending);
  };

  const toggleSingleKeys = () => {
    const next = !singleKeyOn;
    writePreference(singleKeyPreferenceKey, next ? "on" : "off");
    setSingleKeyOn(next);
    setAnnouncement(
      next ? "Single-key shortcuts are on." : "Single-key shortcuts are off."
    );
  };

  const runResult = (hit: SearchHit) => {
    openerRef.current = null;
    setOpen(false);
    router.push(
      hit.type === "note"
        ? noteInspectorHref(
            window.location.pathname,
            window.location.search,
            hit.id
          )
        : hit.href
    );
  };

  const runAction = async (
    hit: SearchHit,
    action: SearchAction,
    today: string
  ) => {
    if (working || !undo) return;
    setWorking(true);
    setActionError("");
    const ticket = undo.begin();
    const form = new FormData();
    form.set("id", hit.id);
    try {
      if (action === "complete") {
        const result = await completeTaskWithUndoAction(form);
        if (!result.ok) {
          setActionError(result.message);
          return;
        }
        if (result.undo)
          undo.report(ticket, { title: hit.title, record: result.undo });
      } else {
        form.set("startDate", today);
        const result = await planTaskAction(form);
        if (!result.ok) {
          setActionError(result.message);
          return;
        }
        if (result.undo)
          undo.report(ticket, {
            title: result.title,
            record: result.undo,
            verb: result.verb
          });
      }
      setOpen(false);
    } catch {
      setActionError("That did not work. Try again.");
    } finally {
      setWorking(false);
    }
  };

  const runItem = (item: Item, action = -1) => {
    if (item.kind === "result") {
      if (action >= 0 && search.status === "ok") {
        void runAction(item.hit, item.hit.actions[action], search.today);
        return;
      }
      runResult(item.hit);
      return;
    }
    runCommand(item.command);
  };

  const runCommand = (command: PaletteCommand) => {
    if (command.action === "open-capture") {
      // Capture opens over the page, which stays where it is. Focus goes back
      // to what opened the palette when capture closes.
      const opener = openerRef.current;
      openerRef.current = null;
      dialogRef.current?.close();
      requestCapture(opener);
      return;
    }
    if (command.action === "toggle-single-key") {
      setOpen(false);
      toggleSingleKeys();
      openerRef.current = null;
      document.getElementById(mainId)?.focus();
      return;
    }
    if (!command.href) return;
    if (
      command.href === captureHref &&
      window.location.pathname === tasksPath
    ) {
      // Already on Tasks: capture in place, keeping query and editor state.
      openerRef.current = null;
      pendingFocusRef.current = captureFieldId;
      setOpen(false);
      captureInPlace();
      return;
    }
    if (command.href === window.location.pathname) {
      // Re-selecting the current page would drop its query and editor state.
      setOpen(false);
      return;
    }
    // Navigation replaces the page, so the opener is not restored.
    openerRef.current = null;
    pendingFocusRef.current =
      command.href === captureHref ? captureFieldId : null;
    setOpen(false);
    router.push(command.href);
  };

  React.useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (isPaletteShortcut(event, isMacPlatform())) {
        event.preventDefault();
        if (dialogRef.current?.open) setOpen(false);
        else if (!anotherDialogIsOpen()) openPalette();
        return;
      }
      if (dialogRef.current?.open) return;
      // Single keys never navigate away from an open dialog or an unsaved task editor.
      if (anotherDialogIsOpen() || document.getElementById("task-editor"))
        return;
      const target = targetLike(event.target);
      if (!shouldRunSingleKey(event, target, singleKeyOn)) return;
      if (workbench) {
        const destination = workbenchSingleKey(event.key);
        if (!destination) return;
        event.preventDefault();
        if (destination.kind === "capture") requestCapture();
        else if (destination.kind === "palette") openPalette();
        else if (destination.href !== window.location.pathname)
          router.push(destination.href);
        return;
      }
      const href = singleKeyDestination(event.key);
      if (!href) return;
      event.preventDefault();
      if (href === captureHref && window.location.pathname === tasksPath) {
        captureInPlace();
        return;
      }
      if (href === window.location.pathname) return;
      router.push(href);
      if (href === captureHref) focusWhenPresent(captureFieldId);
    }
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener(openPaletteEvent, openPalette);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener(openPaletteEvent, openPalette);
    };
  }, [openPalette, router, singleKeyOn, workbench]);

  const onInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    const count = items.length;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActionIndex(-1);
      setActive(count ? (activeIndex + 1) % count : 0);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActionIndex(-1);
      setActive(count ? (activeIndex - 1 + count) % count : 0);
    } else if (
      event.key === "ArrowRight" &&
      activeActions.length &&
      event.currentTarget.selectionStart === event.currentTarget.value.length
    ) {
      event.preventDefault();
      setActionIndex(nextActionIndex(actionIndex, activeActions.length, 1));
    } else if (event.key === "ArrowLeft" && actionIndex >= 0) {
      event.preventDefault();
      setActionIndex(nextActionIndex(actionIndex, activeActions.length, -1));
    } else if (event.key === "Enter") {
      const item = items[activeIndex];
      if (!item) return;
      event.preventDefault();
      runItem(item, actionIndex);
    }
  };

  const shortcutLabel = isMac ? "⌘K" : "Ctrl K";
  const searching = workbench && search.status === "loading";
  const searchEmpty =
    workbench &&
    search.status === "ok" &&
    search.results.length === 0 &&
    items.every((item) => item.kind === "command");
  const activeDescendant = activeItem
    ? actionIndex >= 0 && activeActions[actionIndex]
      ? `command-option-${activeIndex}-action-${actionIndex}`
      : `command-option-${activeIndex}`
    : undefined;
  let lastGroup = "";

  return (
    <>
      <div role="status" aria-live="polite" className="sr-only">
        {announcement}
      </div>
      <dialog
        ref={dialogRef}
        aria-labelledby="command-palette-title"
        data-command-palette
        onKeyDown={(event) => {
          if (workbench) trapTab(event.nativeEvent, event.currentTarget);
        }}
        onCancel={onCancel}
        onClose={handleClose}
        onClick={(event) => {
          if (event.target === event.currentTarget) dialogRef.current?.close();
        }}
        className={cn(
          "m-auto w-[min(92vw,32rem)] rounded-xl border bg-card p-0 text-card-foreground shadow-lg backdrop:bg-foreground/30",
          workbench && "[animation:wb-pop_var(--motion-enter)_ease-out]"
        )}
      >
        <div className="p-4">
          <h2
            id="command-palette-title"
            className="font-display text-lg font-medium"
          >
            Commands
          </h2>
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-label={
              workbench
                ? "Search commands and your workspace"
                : "Filter commands"
            }
            aria-expanded="true"
            aria-controls="command-palette-list"
            aria-autocomplete="list"
            aria-activedescendant={activeDescendant}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
              setActionIndex(-1);
              setActionError("");
            }}
            onKeyDown={onInputKeyDown}
            placeholder={
              workbench
                ? "Type a command, or search tasks, assignments, projects and notes"
                : "Type a command"
            }
            autoComplete="off"
            spellCheck={false}
            className="mt-3 flex h-11 w-full rounded-md border border-control-border bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <ul
            id="command-palette-list"
            role="listbox"
            aria-label="Commands"
            aria-busy={searching}
            className="mt-3 max-h-[min(60vh,28rem)] space-y-1 overflow-y-auto"
          >
            {items.length === 0 ? (
              <li
                role="presentation"
                className="px-3 py-2 text-sm text-muted-foreground"
              >
                No commands match.
              </li>
            ) : null}
            {items.map((item, index) => {
              const group =
                item.kind === "result" ? searchTypeLabels[item.hit.type] : "";
              const heading =
                workbench && item.kind === "result" && group !== lastGroup
                  ? group
                  : null;
              lastGroup = item.kind === "result" ? group : lastGroup;
              const selected = index === activeIndex;
              if (item.kind === "command") {
                const { command } = item;
                return (
                  <li
                    key={command.id}
                    id={`command-option-${index}`}
                    role="option"
                    aria-selected={selected}
                    onMouseMove={() => setActive(index)}
                    onClick={() => runCommand(command)}
                    className={cn(
                      "flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-md px-3 text-sm",
                      selected
                        ? "bg-accent text-accent-foreground"
                        : "text-foreground"
                    )}
                  >
                    <span>{command.label}</span>
                    {command.hint ? (
                      <kbd className="rounded border px-1.5 text-xs text-muted-foreground">
                        {command.hint}
                      </kbd>
                    ) : null}
                  </li>
                );
              }
              const { hit } = item;
              return (
                <React.Fragment key={`${hit.type}-${hit.id}`}>
                  {heading ? (
                    <li
                      role="presentation"
                      className="px-3 pt-2 text-xs font-medium uppercase text-muted-foreground"
                    >
                      {heading}s
                    </li>
                  ) : null}
                  <li
                    id={`command-option-${index}`}
                    role="option"
                    aria-selected={selected}
                    data-result-type={hit.type}
                    onMouseMove={() => setActive(index)}
                    onPointerDown={(event) => {
                      touchPointer.current = event.pointerType === "touch";
                    }}
                    onClick={() => {
                      // On touch the first tap selects a result and reveals its
                      // actions; a second tap on the selected result opens it.
                      if (touchPointer.current && !selected) {
                        setActive(index);
                        return;
                      }
                      runResult(hit);
                    }}
                    className={cn(
                      "flex min-h-11 cursor-pointer flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-md px-3 py-1.5 text-sm",
                      selected
                        ? "bg-accent text-accent-foreground"
                        : "text-foreground"
                    )}
                  >
                    <span className="min-w-0 flex-1 basis-48">
                      <span className="flex items-center gap-2">
                        <span className="shrink-0 rounded border px-1.5 text-[11px] font-medium uppercase text-muted-foreground">
                          {searchTypeLabels[hit.type]}
                        </span>
                        <span className="min-w-0 truncate font-medium">
                          {hit.title}
                        </span>
                      </span>
                      {hit.context ? (
                        <span className="block truncate text-xs text-muted-foreground">
                          {hit.context}
                        </span>
                      ) : null}
                    </span>
                    {hit.actions.length ? (
                      <span
                        className={cn(
                          "gap-1",
                          // Actions belong to the selected result only, on every device.
                          selected ? "flex" : "hidden"
                        )}
                      >
                        {hit.actions.map((action, actionPosition) => (
                          <button
                            key={action}
                            type="button"
                            tabIndex={-1}
                            id={`command-option-${index}-action-${actionPosition}`}
                            disabled={working || search.status !== "ok"}
                            aria-label={`${searchActionLabels[action]}: ${hit.title}`}
                            onClick={(event) => {
                              event.stopPropagation();
                              if (search.status === "ok")
                                void runAction(hit, action, search.today);
                            }}
                            className={cn(
                              "min-h-11 rounded-md border bg-background px-3 text-xs font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:min-h-9 md:px-2",
                              selected &&
                                actionIndex === actionPosition &&
                                "ring-2 ring-ring"
                            )}
                          >
                            {searchActionLabels[action]}
                          </button>
                        ))}
                      </span>
                    ) : null}
                  </li>
                </React.Fragment>
              );
            })}
          </ul>
          {workbench ? (
            <div className="mt-2 min-h-5 text-xs" aria-live="polite">
              {actionError ? (
                <p role="alert" className="text-destructive">
                  {actionError}
                </p>
              ) : working ? (
                <p className="text-muted-foreground">Working…</p>
              ) : searching ? (
                <p className="text-muted-foreground">Searching…</p>
              ) : search.status === "error" ? (
                <p className="flex items-center gap-2 text-destructive">
                  <span role="alert">{search.message}</span>
                  <button
                    type="button"
                    onClick={() => setRetry((n) => n + 1)}
                    className="rounded px-1 font-medium underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    Retry
                  </button>
                </p>
              ) : searchEmpty ? (
                <p className="text-muted-foreground">
                  Nothing in your tasks, assignments, projects or notes matches
                  &ldquo;{search.status === "ok" ? search.query : ""}&rdquo;.
                </p>
              ) : query.trim().length > 0 &&
                query.trim().length < MIN_QUERY_LENGTH ? (
                <p className="text-muted-foreground">
                  Type {MIN_QUERY_LENGTH} or more characters to search your
                  workspace.
                </p>
              ) : null}
            </div>
          ) : null}
          <p className="mt-2 text-xs text-muted-foreground">
            {/* Keyboard hints apply only where a keyboard is likely; touch gets a plain instruction. */}
            <span className="hidden md:inline">
              {shortcutLabel} opens this list.{" "}
              {workbench
                ? "Up and Down choose, Right reaches a task's actions, Enter runs, Escape closes. "
                : ""}
            </span>
            <span className="md:hidden">
              {workbench
                ? "Tap a result to select it, tap again to open it. "
                : "Tap a result to run it. "}
            </span>
            Single-key shortcuts are {singleKeyOn ? "on" : "off"}; they never
            work while typing.
          </p>
        </div>
      </dialog>
    </>
  );
}
