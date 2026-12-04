import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

/**
 * Database readiness probe for GET /api/health.
 *
 * An HTTP-level timeout alone does not stop the underlying query: the Prisma
 * call keeps a pool connection busy after the response is sent, and a probe
 * every 10 seconds during a database stall would pile up waiters. This probe
 * bounds every stage instead:
 *
 * 1. Single flight: concurrent health requests share one probe, so health
 *    checks never hold more than one pool connection at a time.
 * 2. `maxWait`: give up quickly if no pool connection is free, instead of
 *    queueing behind application queries (Prisma's default pool wait is 10 s).
 * 3. `SET LOCAL statement_timeout`: PostgreSQL itself cancels the query
 *    server-side, releasing the backend and the connection.
 * 4. Transaction `timeout`: Prisma rolls back and frees the connection if the
 *    server does not answer at all.
 * 5. A probe older than `staleProbeMs` is abandoned, so a probe that never
 *    settles cannot make every later health check report unavailable forever.
 * 6. At most `maxUnsettledProbes` probes may be unsettled at once, counting
 *    abandoned ones. Bounds 3 and 4 rely on the database or the query engine
 *    answering; if the driver or the network stalls (for example a
 *    half-open TCP connection), an abandoned probe can keep its pool
 *    connection until the operating system or the query engine gives up on
 *    the socket. Without this cap, a long stall would start a new probe, and
 *    pin a new connection, every `staleProbeMs`. With it, health checks pin
 *    at most two connections and otherwise fail fast without touching the
 *    pool, until a stuck probe settles.
 *
 * What this cannot do: cancel a probe stuck inside the query engine. Only a
 * socket-level bound (the `socket_timeout` connection URL argument, or TCP
 * keepalive) releases that connection; see docs/OPERATIONS.md.
 */
export const healthTimeouts = {
  acquireMs: 1_000,
  statementMs: 1_500,
  transactionMs: 2_500,
  responseMs: 3_000,
  staleProbeMs: 10_000,
  maxUnsettledProbes: 2
} as const;

/** Raised without touching the pool while earlier probes are still stuck. */
export class HealthProbeStuckError extends Error {
  constructor() {
    super("Earlier database readiness probes have not settled.");
    this.name = "HealthProbeStuckError";
  }
}

const readinessQuery = Prisma.sql`SELECT 1`;

let inFlight: { promise: Promise<void>; startedAt: number } | null = null;
let unsettled = 0;

async function probe(query: Prisma.Sql) {
  await prisma.$transaction(
    async (tx) => {
      // SET cannot take bind parameters; the value is a trusted constant.
      await tx.$executeRawUnsafe(
        `SET LOCAL statement_timeout = ${healthTimeouts.statementMs}`
      );
      await tx.$queryRaw(query);
    },
    {
      maxWait: healthTimeouts.acquireMs,
      timeout: healthTimeouts.transactionMs
    }
  );
}

/**
 * Resolves when the database answered a trivial query; rejects otherwise.
 * `query` exists only so tests can substitute a slow statement.
 */
export function checkDatabase(query: Prisma.Sql = readinessQuery) {
  const now = Date.now();
  if (inFlight && now - inFlight.startedAt < healthTimeouts.staleProbeMs)
    return inFlight.promise;
  if (unsettled >= healthTimeouts.maxUnsettledProbes)
    return Promise.reject(new HealthProbeStuckError());
  unsettled++;
  const current = {
    startedAt: now,
    promise: probe(query).finally(() => {
      unsettled--;
      if (inFlight === current) inFlight = null;
    })
  };
  inFlight = current;
  return current.promise;
}
