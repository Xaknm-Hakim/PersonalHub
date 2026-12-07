import { captureHref, navItems } from "@/lib/navigation";
import type { PaletteCommand } from "@/lib/shortcuts";
import { moreDestinations, primaryDestinations } from "@/lib/workbench-nav";

/**
 * One registry of palette commands. Registration is explicit and ids are
 * unique, so a feature cannot silently shadow another command. Order is the
 * registration order, which keeps the palette stable across renders.
 */
export class CommandRegistry {
  private readonly commands = new Map<string, PaletteCommand>();

  register(command: PaletteCommand): () => void {
    if (this.commands.has(command.id))
      throw new Error(`Command ${command.id} is already registered.`);
    this.commands.set(command.id, command);
    return () => this.unregister(command.id);
  }

  unregister(id: string): void {
    this.commands.delete(id);
  }

  get(id: string): PaletteCommand | undefined {
    return this.commands.get(id);
  }

  list(): PaletteCommand[] {
    return [...this.commands.values()];
  }
}

/** Builds the commands the palette shows today, in their existing order. */
export function buildPaletteRegistry(singleKeyOn: boolean): CommandRegistry {
  const hints: Record<string, string> = {
    "/": "d",
    "/tasks": "t"
  };
  const registry = new CommandRegistry();
  for (const item of navItems)
    registry.register({
      id: `go:${item.href}`,
      label: `Go to ${item.label}`,
      href: item.href,
      hint: singleKeyOn ? hints[item.href] : undefined
    });
  registry.register({
    id: "capture",
    label: "Capture a task",
    href: captureHref,
    hint: singleKeyOn ? "c" : undefined
  });
  registry.register({
    id: "single-key",
    label: singleKeyOn
      ? "Turn single-key shortcuts off"
      : "Turn single-key shortcuts on",
    action: "toggle-single-key"
  });
  return registry;
}

/** Single-key hints for Workbench commands, keyed by command id. */
const workbenchHints: Record<string, string> = {
  "go:/": "d",
  "go:/inbox": "i",
  "go:/planning": "p",
  "go:/tasks": "t",
  capture: "c"
};

/** The Workbench names a workspace by what it is, not by its rail label. */
const workbenchLabels: Record<string, string> = {
  "/planning": "Planning Desk"
};

/**
 * Commands for the Workbench palette: one navigation command for every
 * Workbench workspace, a capture command that opens the global overlay, and
 * the single-key toggle. The v4.0 palette keeps using buildPaletteRegistry.
 */
export function buildWorkbenchRegistry(singleKeyOn: boolean): CommandRegistry {
  const registry = new CommandRegistry();
  const seen = new Set<string>();
  for (const item of [...primaryDestinations, ...moreDestinations]) {
    if (seen.has(item.href)) continue;
    seen.add(item.href);
    const id = `go:${item.href}`;
    registry.register({
      id,
      label: `Go to ${workbenchLabels[item.href] ?? item.label}`,
      href: item.href,
      hint: singleKeyOn ? workbenchHints[id] : undefined
    });
  }
  registry.register({
    id: "capture",
    label: "Capture a task",
    action: "open-capture",
    hint: singleKeyOn ? workbenchHints.capture : undefined
  });
  registry.register({
    id: "single-key",
    label: singleKeyOn
      ? "Turn single-key shortcuts off"
      : "Turn single-key shortcuts on",
    action: "toggle-single-key"
  });
  return registry;
}
