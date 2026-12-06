"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Command } from "lucide-react";
import { Button } from "@/components/ui/button";
import { openSectionEvent } from "@/components/mobile-sections";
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
  type PaletteCommand,
  type TargetLike
} from "@/lib/shortcuts";
import { cn } from "@/lib/utils";

const mainId = "main";
const captureFieldId = "quick-title";
const tasksPath = "/tasks";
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
  variant: "row" | "icon";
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
export function CommandPalette() {
  const router = useRouter();
  const dialogRef = React.useRef<HTMLDialogElement>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const openerRef = React.useRef<HTMLElement | null>(null);
  const pendingFocusRef = React.useRef<string | null>(null);
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [active, setActive] = React.useState(0);
  const [singleKeyOn, setSingleKeyOn] = React.useState(false);
  const [isMac, setIsMac] = React.useState(false);
  const [announcement, setAnnouncement] = React.useState("");

  React.useEffect(() => {
    setIsMac(isMacPlatform());
    setSingleKeyOn(readPreference(singleKeyPreferenceKey) === "on");
  }, []);

  const commands = React.useMemo(() => {
    const list = filterCommands(paletteCommands(singleKeyOn), query);
    const find = findTasksCommand(query);
    return find ? [...list, find] : list;
  }, [query, singleKeyOn]);

  const activeIndex = Math.min(active, Math.max(commands.length - 1, 0));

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
  }, [activeIndex, open, commands.length]);

  const openPalette = React.useCallback(() => {
    openerRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setQuery("");
    setActive(0);
    setOpen(true);
  }, []);

  const handleClose = () => {
    setOpen(false);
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

  const runCommand = (command: PaletteCommand) => {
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
  }, [openPalette, router, singleKeyOn]);

  const onInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive(commands.length ? (activeIndex + 1) % commands.length : 0);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive(
        commands.length
          ? (activeIndex - 1 + commands.length) % commands.length
          : 0
      );
    } else if (event.key === "Enter") {
      const command = commands[activeIndex];
      if (!command) return;
      event.preventDefault();
      runCommand(command);
    }
  };

  const shortcutLabel = isMac ? "⌘K" : "Ctrl K";

  return (
    <>
      <div role="status" aria-live="polite" className="sr-only">
        {announcement}
      </div>
      <dialog
        ref={dialogRef}
        aria-labelledby="command-palette-title"
        onClose={handleClose}
        className="m-auto w-[min(92vw,32rem)] rounded-xl border bg-card p-0 text-card-foreground shadow-lg backdrop:bg-foreground/30"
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
            aria-label="Filter commands"
            aria-expanded="true"
            aria-controls="command-palette-list"
            aria-autocomplete="list"
            aria-activedescendant={
              commands[activeIndex]
                ? `command-option-${activeIndex}`
                : undefined
            }
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={onInputKeyDown}
            placeholder="Type a command"
            autoComplete="off"
            spellCheck={false}
            className="mt-3 flex h-11 w-full rounded-md border border-control-border bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <ul
            id="command-palette-list"
            role="listbox"
            aria-label="Commands"
            className="mt-3 max-h-80 space-y-1 overflow-y-auto"
          >
            {commands.length === 0 ? (
              <li
                role="presentation"
                className="px-3 py-2 text-sm text-muted-foreground"
              >
                No commands match.
              </li>
            ) : null}
            {commands.map((command, index) => (
              <li
                key={command.id}
                id={`command-option-${index}`}
                role="option"
                aria-selected={index === activeIndex}
                onMouseMove={() => setActive(index)}
                onClick={() => runCommand(command)}
                className={cn(
                  "flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-md px-3 text-sm",
                  index === activeIndex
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
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted-foreground">
            {shortcutLabel} opens this list. Single-key shortcuts are{" "}
            {singleKeyOn ? "on" : "off"}; they never work while typing.
          </p>
        </div>
      </dialog>
    </>
  );
}
