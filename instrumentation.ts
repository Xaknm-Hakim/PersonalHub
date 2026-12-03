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
  logEvent("error", "server_request_error", {
    errorType: error instanceof Error ? error.name : typeof error,
    digest,
    method: /^[A-Z]{3,7}$/.test(request.method) ? request.method : "OTHER",
    routePath: context.routePath.slice(0, 200),
    routeType: context.routeType,
    routerKind: context.routerKind
  });
};
