import { prisma } from "@/lib/prisma";
import { logEvent } from "@/lib/logging";

const staleThrottleMs = 24 * 60 * 60 * 1000;

/**
 * Bounds on authentication cleanup, which runs on the login path:
 *
 * - `batchSize`: each run deletes at most this many rows per table, so a large
 *   backlog (for example throttle rows left by a distributed attack) is
 *   drained over several logins instead of in one long statement.
 * - `acquireMs`, `statementMs`, `lockMs`, `transactionMs`: the run gives up
 *   quickly if no pool connection is free, PostgreSQL cancels a slow delete
 *   server-side, rows locked by a concurrent login are skipped rather than
 *   waited for, and the whole transaction is bounded.
 * - `requestBudgetMs`: the most a login waits for cleanup. A run that takes
 *   longer finishes in the background, still under the bounds above.
 */
export const authPruneLimits = {
  batchSize: 500,
  acquireMs: 500,
  statementMs: 1_000,
  lockMs: 200,
  transactionMs: 2_000,
  requestBudgetMs: 750
} as const;

/** Timestamp columns are `timestamp without time zone` holding UTC. */
const utc = (date: Date) => date.toISOString();

/**
 * Removes authentication rows that can no longer affect any decision:
 * sessions past their absolute expiry, and throttle rows untouched for a day
 * that are not currently blocking. Both tables otherwise only grow, because
 * expired sessions are deleted lazily and only when presented again.
 *
 * Safe to run at any time; it never touches live sessions or active blocks.
 */
export async function pruneExpiredAuthState(
  now = new Date(),
  batchSize: number = authPruneLimits.batchSize
) {
  const staleBefore = new Date(now.getTime() - staleThrottleMs);
  const [sessions, throttles] = await prisma.$transaction(
    async (tx) => {
      // SET cannot take bind parameters; the values are trusted constants.
      await tx.$executeRawUnsafe(
        `SET LOCAL statement_timeout = ${authPruneLimits.statementMs}`
      );
      await tx.$executeRawUnsafe(
        `SET LOCAL lock_timeout = ${authPruneLimits.lockMs}`
      );
      const sessions = await tx.$executeRaw`
        DELETE FROM "Session" WHERE "id" IN (
          SELECT "id" FROM "Session"
          WHERE "expiresAt" <= CAST(${utc(now)} AS timestamptz) AT TIME ZONE 'UTC'
          ORDER BY "expiresAt"
          LIMIT ${batchSize}
          FOR UPDATE SKIP LOCKED
        )`;
      const throttles = await tx.$executeRaw`
        DELETE FROM "LoginThrottle" WHERE "key" IN (
          SELECT "key" FROM "LoginThrottle"
          WHERE "updatedAt" < CAST(${utc(staleBefore)} AS timestamptz) AT TIME ZONE 'UTC'
            AND ("blockedUntil" IS NULL
              OR "blockedUntil" <= CAST(${utc(now)} AS timestamptz) AT TIME ZONE 'UTC')
          LIMIT ${batchSize}
          FOR UPDATE SKIP LOCKED
        )`;
      return [sessions, throttles] as const;
    },
    {
      maxWait: authPruneLimits.acquireMs,
      timeout: authPruneLimits.transactionMs
    }
  );
  if (sessions || throttles)
    logEvent("info", "auth_state_pruned", {
      sessions,
      throttles,
      backlogRemaining: sessions === batchSize || throttles === batchSize
    });
  return { sessions, throttles };
}

/**
 * Best-effort cleanup for request paths. Failures are logged, never thrown,
 * and the caller waits at most `budgetMs`; a slower run continues in the
 * background under the database bounds in `authPruneLimits`.
 */
export async function pruneExpiredAuthStateQuietly({
  budgetMs = authPruneLimits.requestBudgetMs,
  prune = () => pruneExpiredAuthState()
}: { budgetMs?: number; prune?: () => Promise<unknown> } = {}) {
  const run = prune().then(
    () => "done" as const,
    (error: unknown) => {
      logEvent("warn", "auth_state_prune_failed", {
        errorType: error instanceof Error ? error.name : typeof error
      });
      return "failed" as const;
    }
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const budget = new Promise<"budget">((resolve) => {
    timer = setTimeout(() => resolve("budget"), budgetMs);
  });
  const outcome = await Promise.race([run, budget]);
  clearTimeout(timer);
  if (outcome === "budget")
    logEvent("info", "auth_state_prune_deferred", { budgetMs });
}
