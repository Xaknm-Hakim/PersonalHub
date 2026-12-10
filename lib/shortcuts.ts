import {
  buildPaletteRegistry,
  buildWorkbenchRegistry
} from "@/lib/command-registry";
import { captureHref } from "@/lib/navigation";

/** Browser preference that turns single-key shortcuts on. Off by default. */
export const singleKeyPreferenceKey = "personalhub-single-key-shortcuts";

export type KeyLike = {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  isComposing: boolean;
  keyCode?: number;
  repeat?: boolean;
};

export type TargetLike = {
  tagName: string;
  type?: string;
  isContentEditable?: boolean;
} | null;

export type PaletteCommand = {
  id: string;
  label: string;
  /** Single-key hint shown beside the command when shortcuts are on. */
  hint?: string;
  href?: string;
  action?: PaletteAction;
};

export type PaletteAction = "toggle-single-key" | "open-capture";

const nonTextInputTypes = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "hidden",
  "image",
  "radio",
  "range",
  "reset",
  "submit"
]);

/** Fields where a typed letter belongs to the user, never to a shortcut. */
export function isEditableTarget(target: TargetLike): boolean {
  if (!target) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName.toUpperCase();
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") {
    return !nonTextInputTypes.has((target.type ?? "text").toLowerCase());
  }
  return false;
}

/** Cmd+K on macOS, Ctrl+K everywhere else. Composition never opens or closes the palette. */
export function isPaletteShortcut(event: KeyLike, isMac: boolean): boolean {
  if (event.isComposing || event.keyCode === 229) return false;
  if (event.altKey || event.shiftKey) return false;
  const modifier = isMac
    ? event.metaKey && !event.ctrlKey
    : event.ctrlKey && !event.metaKey;
  return modifier && event.key.toLowerCase() === "k";
}

/** Single keys only fire with no modifiers, outside editable fields, and never mid-composition. */
export function shouldRunSingleKey(
  event: KeyLike,
  target: TargetLike,
  enabled: boolean
): boolean {
  if (!enabled) return false;
  if (event.isComposing || event.keyCode === 229) return false;
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey)
    return false;
  if (event.repeat) return false;
  return !isEditableTarget(target);
}

/** Only non-destructive navigation is bound to a single key. */
export function singleKeyDestination(key: string): string | undefined {
  switch (key) {
    case "c":
      return captureHref;
    case "t":
      return "/tasks";
    case "d":
      return "/";
    default:
      return undefined;
  }
}

/** What a single key does in the Workbench. Navigation and opening overlays only. */
export type WorkbenchKeyTarget =
  | { kind: "href"; href: string }
  | { kind: "capture" }
  | { kind: "palette" };

export function workbenchSingleKey(
  key: string
): WorkbenchKeyTarget | undefined {
  switch (key) {
    case "c":
    case "n":
      return { kind: "capture" };
    case "/":
      return { kind: "palette" };
    case "d":
      return { kind: "href", href: "/" };
    case "i":
      return { kind: "href", href: "/inbox" };
    case "p":
      return { kind: "href", href: "/planning" };
    case "t":
      return { kind: "href", href: "/tasks" };
    default:
      return undefined;
  }
}

export function paletteCommands(singleKeyOn: boolean): PaletteCommand[] {
  return buildPaletteRegistry(singleKeyOn).list();
}

export function workbenchPaletteCommands(
  singleKeyOn: boolean
): PaletteCommand[] {
  return buildWorkbenchRegistry(singleKeyOn).list();
}

export function filterCommands(
  commands: PaletteCommand[],
  query: string
): PaletteCommand[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return commands;
  return commands.filter((command) =>
    command.label.toLowerCase().includes(needle)
  );
}

/** Task search reuses the Tasks page's existing ?q= filter. It searches tasks only. */
export function findTasksCommand(query: string): PaletteCommand | undefined {
  const text = query.trim();
  if (!text) return undefined;
  return {
    id: "find-tasks",
    label: `Find tasks named "${text}"`,
    href: `/tasks?q=${encodeURIComponent(text)}`
  };
}
