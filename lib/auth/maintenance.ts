import { prisma } from "@/lib/prisma";
import { logEvent } from "@/lib/logging";

const staleThrottleMs = 24 * 60 * 60 * 1000;

/**
 * Removes authentication rows that can no longer affect any decision:
 * sessions past their absolute expiry, and throttle rows untouched for a day
 * that are not currently blocking. Both tables otherwise only grow, because
 * expired sessions are deleted lazily and only when presented again.
 *
 * Safe to run at any time; it never touches live sessions or active blocks.
 */
export async function pruneExpiredAuthState(now = new Date()) {
  const [sessions, throttles] = await prisma.$transaction([
    prisma.session.deleteMany({ where: { expiresAt: { lte: now } } }),
    prisma.loginThrottle.deleteMany({
      where: {
        updatedAt: { lt: new Date(now.getTime() - staleThrottleMs) },
        OR: [{ blockedUntil: null }, { blockedUntil: { lte: now } }]
      }
    })
  ]);
  if (sessions.count || throttles.count)
    logEvent("info", "auth_state_pruned", {
      sessions: sessions.count,
      throttles: throttles.count
    });
  return { sessions: sessions.count, throttles: throttles.count };
}

/** Best-effort wrapper for request paths: failures are logged, never thrown. */
export async function pruneExpiredAuthStateQuietly() {
  try {
    await pruneExpiredAuthState();
  } catch (error) {
    logEvent("warn", "auth_state_prune_failed", {
      errorType: error instanceof Error ? error.name : typeof error
    });
  }
}
