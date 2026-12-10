/**
 * Makes everything outside `target` unreachable while a modal layer is open,
 * for layers that are not native dialogs (the mobile inspector sheet). Siblings
 * of the target and of each of its ancestors become inert; elements marked
 * `data-layer-exempt` (the undo toast, the sheet's own backdrop) stay live.
 * Returns a function that restores exactly what this call changed.
 */
export function isolate(target: Element): () => void {
  const changed: Element[] = [];
  let node: Element | null = target;
  while (node && node.parentElement) {
    const parent: Element = node.parentElement;
    for (const sibling of Array.from(parent.children)) {
      if (sibling === node) continue;
      if (["SCRIPT", "STYLE", "LINK"].includes(sibling.tagName)) continue;
      if (sibling.hasAttribute("data-layer-exempt")) continue;
      if (sibling.hasAttribute("inert")) continue;
      sibling.setAttribute("inert", "");
      changed.push(sibling);
    }
    node = parent;
    if (parent === document.body) break;
  }
  return () => {
    for (const element of changed) element.removeAttribute("inert");
  };
}
