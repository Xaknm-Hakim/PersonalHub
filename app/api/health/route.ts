import { prisma } from "@/lib/prisma";
import { logEvent } from "@/lib/logging";

/** Fail fast so container and deploy checks see 503 rather than their own timeout. */
const healthCheckTimeoutMs = 3_000;

class HealthTimeoutError extends Error {
  constructor() {
    super("Database readiness query timed out.");
    this.name = "HealthTimeoutError";
  }
}

export async function GET() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      prisma.$queryRaw`SELECT 1`,
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new HealthTimeoutError()),
          healthCheckTimeoutMs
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
