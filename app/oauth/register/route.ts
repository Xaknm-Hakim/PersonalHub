import { loginThrottleKeyFor } from "@/lib/security/client-ip";
import { logEvent } from "@/lib/logging";
import { remoteMcpContext, remoteMcpLimits } from "@/lib/remote-mcp/config";
import { OAuthFailure, registerClient } from "@/lib/remote-mcp/oauth";
import { rateLimit } from "@/lib/remote-mcp/rate-limit";
import {
  boundedText,
  featureOff,
  oauthError,
  oauthJson,
  rateLimited
} from "@/lib/remote-mcp/responses";

export const dynamic = "force-dynamic";

/** RFC 7591 dynamic client registration, restricted to Claude's callback URL. */
export async function POST(request: Request) {
  if (!remoteMcpContext()) return featureOff();
  const limit = rateLimit(
    `register:${loginThrottleKeyFor(request.headers)}`,
    remoteMcpLimits.registerPerHour,
    60 * 60 * 1000
  );
  if (!limit.allowed) return rateLimited(limit.retryAfterSeconds);
  const text = await boundedText(request, 8 * 1024);
  if (text === null)
    return oauthError("invalid_client_metadata", "Request is too large.", 413);
  let metadata: unknown;
  try {
    metadata = JSON.parse(text);
  } catch {
    return oauthError("invalid_client_metadata", "Body must be JSON.");
  }
  try {
    return oauthJson(await registerClient(metadata), 201);
  } catch (error) {
    if (error instanceof OAuthFailure) {
      logEvent("warn", "remote_mcp_registration_rejected", {
        reason: error.code
      });
      return oauthError(
        error.code,
        error.message,
        error.code === "too_many_clients" ? 429 : 400
      );
    }
    logEvent("error", "remote_mcp_registration_error");
    return oauthError("server_error", "Registration failed.", 500);
  }
}
