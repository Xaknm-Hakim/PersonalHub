import { logEvent } from "@/lib/logging";
import { checkDatabase, healthTimeouts } from "@/lib/health";

class HealthTimeoutError extends Error {
  constructor() {
    super("Database readiness check timed out.");
    this.name = "HealthTimeoutError";
  }
}

/**
 * Public readiness check. The database probe bounds its own connection use
 * and query time (see lib/health.ts); the response deadline below only makes
 * sure the HTTP answer is prompt and non-sensitive.
 */
export async function GET() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      checkDatabase(),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new HealthTimeoutError()),
          healthTimeouts.responseMs
        );
      })
    ]);
    return Response.json(
      { status: "ok" },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    logEvent("error", "health_check_failed", {
      errorType: error instanceof Error ? error.name : typeof error
    });
    return Response.json(
      { status: "unavailable" },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  } finally {
    clearTimeout(timer);
  }
}
