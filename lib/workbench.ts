/**
 * Server-side switch for the v5 Workbench. The flag is read from the process
 * environment only; the browser never sees it and it grants no authorization.
 * Only the exact value "true" enables the Workbench. Unset, empty, or any other
 * value is off, so a malformed deployment keeps the current v4.0 experience.
 */
export const workbenchFlagName = "PERSONALHUB_WORKBENCH";

export function workbenchEnabled(
  environment: Record<string, string | undefined> = process.env
): boolean {
  return environment[workbenchFlagName] === "true";
}
