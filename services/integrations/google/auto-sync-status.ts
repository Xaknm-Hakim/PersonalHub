export type AutomaticSyncState =
  | "syncing"
  | "retrying"
  | "pending"
  | "paused"
  | "up_to_date";

type AutomaticSyncSnapshot = {
  autoSyncEnabled: boolean;
  autoSyncFailureCount: number;
  autoSyncRetryAt: Date | null;
  syncLeaseExpiresAt: Date | null;
  pending: number;
};

/** Settings-page summary of automatic synchronization. Pure and display-only. */
export function describeAutomaticSync(
  snapshot: AutomaticSyncSnapshot,
  now = new Date()
): { state: AutomaticSyncState; label: string } {
  const changes = `${snapshot.pending} change${snapshot.pending === 1 ? "" : "s"}`;
  if (snapshot.syncLeaseExpiresAt && snapshot.syncLeaseExpiresAt > now)
    return { state: "syncing", label: "Synchronizing now." };
  if (!snapshot.pending)
    return {
      state: "up_to_date",
      label: snapshot.autoSyncEnabled
        ? "Up to date."
        : "Up to date. Automatic sync is off."
    };
  if (!snapshot.autoSyncEnabled)
    return {
      state: "paused",
      label: `${changes} waiting. Automatic sync is off; use Sync Now.`
    };
  if (snapshot.autoSyncRetryAt && snapshot.autoSyncRetryAt > now)
    return {
      state: "retrying",
      label: `${changes} waiting. Retrying after ${snapshot.autoSyncFailureCount} failed attempt${snapshot.autoSyncFailureCount === 1 ? "" : "s"}.`
    };
  return { state: "pending", label: `${changes} waiting to sync.` };
}

const syncErrorMessages: Record<string, string> = {
  REAUTHORIZATION_REQUIRED:
    "Google authorization expired or was revoked. Reconnect Google to resume synchronization.",
  MULTIPLE_MANAGED_CALENDARS:
    "More than one PersonalHub calendar exists in Google. Remove the extra calendar, then use Sync Now.",
  PARTIAL_FAILURE:
    "Some items could not be synchronized. Pending changes are kept.",
  NETWORK_ERROR: "Google could not be reached. Pending changes are kept.",
  REQUEST_TIMEOUT: "Google did not respond in time. Pending changes are kept.",
  UNAVAILABLE: "Google was unavailable. Pending changes are kept."
};

/** Owner-facing text for a stored safe error code. Never includes provider details. */
export function describeSyncError(code: string) {
  return (
    syncErrorMessages[code] ??
    "The last synchronization did not complete. Pending changes are kept."
  );
}
