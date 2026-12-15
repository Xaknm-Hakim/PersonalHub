import { loginThrottleKeyFor } from "@/lib/security/client-ip";
import { remoteMcpContext, remoteMcpLimits } from "@/lib/remote-mcp/config";
import { findClient, revokeByToken } from "@/lib/remote-mcp/oauth";
import { rateLimit } from "@/lib/remote-mcp/rate-limit";
import {
  boundedText,
  featureOff,
  oauthError,
  oauthJson,
  rateLimited
} from "@/lib/remote-mcp/responses";

export const dynamic = "force-dynamic";

/** RFC 7009. Always answers 200 for a well-formed request. */
export async function POST(request: Request) {
  if (!remoteMcpContext()) return featureOff();
  const limit = rateLimit(
    `revoke:${loginThrottleKeyFor(request.headers)}`,
    remoteMcpLimits.tokenPerMinute,
    60 * 1000
  );
  if (!limit.allowed) return rateLimited(limit.retryAfterSeconds);
  const text = await boundedText(request, 8 * 1024);
  if (text === null)
    return oauthError("invalid_request", "Request is too large.", 413);
  const form = new URLSearchParams(text);
  const client = await findClient(form.get("client_id"));
  const token = form.get("token");
  if (!client) return oauthError("invalid_client", "Unknown client.", 401);
  if (!token) return oauthError("invalid_request", "token is required.");
  await revokeByToken(token, client.id);
  return oauthJson({});
}
