import { prisma } from "@/lib/prisma";
import { logEvent } from "@/lib/logging";
import { googleIntegrationIsConfigured } from "@/lib/env";
import { GoogleIntegrationError } from "./client";
import { GOOGLE_PROVIDER } from "./constants";
import { runGoogleCalendarSync } from "./service";
import { GoogleSyncError } from "./sync";

/**
 * Automatic one-way projection of recorded task and assignment changes.
 *
 * PostgreSQL triggers record every relevant change in `CalendarSyncChange`
 * inside the source mutation's transaction. A single in-process timer started
 * from `instrumentation.ts` polls for pending changes and projects them through
 * the same leased path as Sync Now. Nothing here runs inside an HTTP request,
 * so Google availability never affects saving a task or assignment.
 */

/** How often the worker looks for pending changes. */
export const AUTO_SYNC_POLL_MS = 15_000;
/** First retry delay after a failed run; doubles per consecutive failure. */
export const AUTO_SYNC_RETRY_BASE_MS = 60_000;
/** Longest delay between retries of a failing run. */
export const AUTO_SYNC_RETRY_MAX_MS = 30 * 60_000;

export function automaticSyncRetryDelayMs(consecutiveFailures: number) {
  const exponent = Math.min(Math.max(consecutiveFailures - 1, 0), 10);
  return Math.min(
    AUTO_SYNC_RETRY_BASE_MS * 2 ** exponent,
    AUTO_SYNC_RETRY_MAX_MS
  );
}

export type AutomaticSyncOutcome =
  | "not_connected"
  | "disabled"
  | "idle"
  | "backing_off"
  | "busy"
  | "settled"
  | "synced"
  | "failed";

type AutomaticSyncOptions = Omit<
  NonNullable<Parameters<typeof runGoogleCalendarSync>[0]>,
  "mode"
> & { now?: () => Date };

function errorCode(error: unknown) {
  return error instanceof GoogleIntegrationError ||
    error instanceof GoogleSyncError
    ? error.code
    : "UNEXPECTED";
}

/**
 * One automatic attempt. Makes no provider request unless a connected,
 * enabled integration has pending changes that can affect the calendar and is
 * not waiting out a retry delay.
 */
export async function runAutomaticGoogleSync(
  options: AutomaticSyncOptions = {}
): Promise<AutomaticSyncOutcome> {
  const now = options.now ?? (() => new Date());
  const integration = await prisma.integration.findUnique({
    where: { provider: GOOGLE_PROVIDER },
    select: {
      id: true,
      status: true,
      encryptedRefreshToken: true,
      autoSyncEnabled: true,
      autoSyncFailureCount: true,
      autoSyncRetryAt: true,
      lastSuccessfulSyncAt: true
    }
  });
  if (
    !integration ||
    integration.status !== "connected" ||
    !integration.encryptedRefreshToken
  )
    return "not_connected";
  if (!integration.autoSyncEnabled) return "disabled";
  if (!(await prisma.calendarSyncChange.count())) return "idle";
  if (integration.autoSyncRetryAt && integration.autoSyncRetryAt > now())
    return "backing_off";

  try {
    const result = await runGoogleCalendarSync({
      ...options,
      mode: "automatic"
    });
    return result ? "synced" : "settled";
  } catch (error) {
    const code = errorCode(error);
    // Another run (manual or automatic) holds the lease; its changes, and any
    // made meanwhile, are picked up by the next poll without a penalty.
    if (code === "SYNC_IN_PROGRESS") return "busy";
    // Disconnect or reauthorization happened; the integration state now
    // prevents further provider requests until the owner reconnects.
    if (code === "NOT_CONNECTED") return "not_connected";
    const failures = integration.autoSyncFailureCount + 1;
    const retryAt = new Date(
      now().getTime() + automaticSyncRetryDelayMs(failures)
    );
    // Compare-and-set against the state this run read before taking the lease:
    // if a newer run has succeeded or changed the failure state since, this
    // stale failure must not overwrite it.
    await prisma.integration.updateMany({
      where: {
        id: integration.id,
        autoSyncFailureCount: integration.autoSyncFailureCount,
        lastSuccessfulSyncAt: integration.lastSuccessfulSyncAt
      },
      data: { autoSyncFailureCount: failures, autoSyncRetryAt: retryAt }
    });
    logEvent("warn", "google_calendar_auto_sync_deferred", {
      provider: GOOGLE_PROVIDER,
      integrationId: integration.id,
      operation: "automatic_sync",
      errorCode: code,
      consecutiveFailures: failures,
      retryAt: retryAt.toISOString()
    });
    return code === "REAUTHORIZATION_REQUIRED" ? "not_connected" : "failed";
  }
}

export async function setGoogleAutomaticSync(enabled: boolean) {
  await prisma.integration.updateMany({
    where: { provider: GOOGLE_PROVIDER },
    data: enabled
      ? {
          autoSyncEnabled: true,
          autoSyncFailureCount: 0,
          autoSyncRetryAt: null
        }
      : { autoSyncEnabled: false }
  });
  logEvent("info", "google_calendar_auto_sync_toggled", {
    provider: GOOGLE_PROVIDER,
    enabled
  });
}

/** Pending-change summary for the settings page. Never contacts Google. */
export async function googleAutomaticSyncBacklog() {
  const [pending, oldest] = await Promise.all([
    prisma.calendarSyncChange.count(),
    prisma.calendarSyncChange.findFirst({
      orderBy: { changedAt: "asc" },
      select: { changedAt: true }
    })
  ]);
  return { pending, oldestPendingAt: oldest?.changedAt ?? null };
}

type WorkerState = {
  timer?: ReturnType<typeof setTimeout>;
  running: boolean;
};

const workerKey = Symbol.for("personalhub.googleAutomaticSyncWorker");
const workerGlobal = globalThis as typeof globalThis & {
  [workerKey]?: WorkerState;
};

/**
 * Starts the single in-process poller. Idempotent per process. Ticks never
 * overlap in-process, and the integration lease serializes runs across
 * processes. The timer is unref'd so it never keeps a process alive.
 */
export function startGoogleAutomaticSyncWorker({
  intervalMs = AUTO_SYNC_POLL_MS,
  run = () => runAutomaticGoogleSync()
}: {
  intervalMs?: number;
  run?: () => Promise<unknown>;
} = {}) {
  if (workerGlobal[workerKey]) return workerGlobal[workerKey];
  const state: WorkerState = { running: false };
  workerGlobal[workerKey] = state;
  const schedule = () => {
    state.timer = setTimeout(tick, intervalMs);
    state.timer.unref?.();
  };
  const tick = async () => {
    if (state.running) return schedule();
    state.running = true;
    try {
      await run();
    } catch (error) {
      logEvent("warn", "google_calendar_auto_sync_tick_failed", {
        provider: GOOGLE_PROVIDER,
        errorType: error instanceof Error ? error.name : typeof error
      });
    } finally {
      state.running = false;
      schedule();
    }
  };
  schedule();
  logEvent("info", "google_calendar_auto_sync_worker_started", {
    provider: GOOGLE_PROVIDER,
    intervalMs
  });
  return state;
}

export function stopGoogleAutomaticSyncWorker() {
  const state = workerGlobal[workerKey];
  if (state?.timer) clearTimeout(state.timer);
  delete workerGlobal[workerKey];
}

/** Server start hook: runs the worker only where Google is configured. */
export function startGoogleAutomaticSyncWorkerIfConfigured(
  environment: Record<string, string | undefined> = process.env
) {
  if (environment.NODE_ENV === "test") return null;
  if (environment.NEXT_PHASE === "phase-production-build") return null;
  if (!googleIntegrationIsConfigured(environment)) return null;
  return startGoogleAutomaticSyncWorker();
}
