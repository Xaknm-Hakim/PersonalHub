/**
 * Next.js server start hook. Starts the automatic Google Calendar
 * synchronization poller in the Node.js server runtime only; see
 * services/integrations/google/auto-sync.ts.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { startGoogleAutomaticSyncWorkerIfConfigured } =
    await import("@/services/integrations/google/auto-sync");
  startGoogleAutomaticSyncWorkerIfConfigured();
}
