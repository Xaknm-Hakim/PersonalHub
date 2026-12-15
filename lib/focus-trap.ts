/**
 * Where Tab should move inside a modal layer. Returns the index to focus, or
 * null when the browser's own move stays inside the layer. A native modal
 * dialog makes the page inert, but Tab at the last control can still leave the
 * document, so Tab wraps explicitly. `current` is -1 when focus is outside the
 * layer's controls (on the dialog itself, for example).
 */
export function trapTabTarget(
  count: number,
  current: number,
  shift: boolean
): number | null {
  if (count <= 0) return null;
  if (current < 0) return shift ? count - 1 : 0;
  if (shift && current === 0) return count - 1;
  if (!shift && current === count - 1) return 0;
  return null;
}

const focusableSelector =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

/** Tab handler for a modal container. Call from the container's keydown. */
export function trapTab(event: KeyboardEvent, container: HTMLElement): void {
  if (event.key !== "Tab" || event.defaultPrevented) return;
  const nodes = [
    ...container.querySelectorAll<HTMLElement>(focusableSelector)
  ].filter((node) => node.getClientRects().length > 0);
  if (!nodes.length) {
    event.preventDefault();
    return;
  }
  const current = nodes.indexOf(document.activeElement as HTMLElement);
  const target = trapTabTarget(nodes.length, current, event.shiftKey);
  if (target === null) return;
  event.preventDefault();
  nodes[target].focus();
}
