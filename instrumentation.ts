import type { Instrumentation } from "next";
import { logEvent } from "@/lib/logging";

/**
 * Structured logging for unhandled server errors in pages, Server Actions,
 * and route handlers. Next.js otherwise prints only an unstructured stack.
 *
 * Logged: error type, digest (matches the digest shown by the error boundary),
 * method, route pattern, and route type. Not logged: the error message, stack,
 * request path or query, headers, or body, because they can contain personal
 * data or credentials.
 */
const expectedRejections = new Set(["AuthError", "OriginError"]);

export const onRequestError: Instrumentation.onRequestError = (
  error,
  request,
  context
) => {
  const digest =
    typeof error === "object" &&
    error !== null &&
    "digest" in error &&
    typeof error.digest === "string" &&
    /^[A-Za-z0-9_-]{1,64}$/.test(error.digest)
      ? error.digest
      : undefined;
  const errorType = error instanceof Error ? error.name : typeof error;
  // Authentication and origin rejections are expected outcomes of the
  // application's own guards, not server faults.
  const rejected = expectedRejections.has(errorType);
  logEvent(
    rejected ? "warn" : "error",
    rejected ? "server_request_rejected" : "server_request_error",
    {
      errorType,
      digest,
      method: /^[A-Z]{3,7}$/.test(request.method) ? request.method : "OTHER",
      routePath: context.routePath.slice(0, 200),
      routeType: context.routeType,
      routerKind: context.routerKind
    }
  );
};

/**
 * Starts the automatic Google Calendar synchronization poller in the Node.js
 * server runtime only; see services/integrations/google/auto-sync.ts.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { startGoogleAutomaticSyncWorkerIfConfigured } =
    await import("@/services/integrations/google/auto-sync");
  startGoogleAutomaticSyncWorkerIfConfigured();
}
