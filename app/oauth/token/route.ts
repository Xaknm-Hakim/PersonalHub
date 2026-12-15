import { loginThrottleKeyFor } from "@/lib/security/client-ip";
import { logEvent } from "@/lib/logging";
import { remoteMcpContext, remoteMcpLimits } from "@/lib/remote-mcp/config";
import {
  OAuthFailure,
  exchangeAuthorizationCode,
  findClient,
  refreshGrant
} from "@/lib/remote-mcp/oauth";
import { rateLimit } from "@/lib/remote-mcp/rate-limit";
import {
  boundedText,
  featureOff,
  oauthError,
  oauthJson,
  rateLimited
} from "@/lib/remote-mcp/responses";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const urls = remoteMcpContext();
  if (!urls) return featureOff();
  const limit = rateLimit(
    `token:${loginThrottleKeyFor(request.headers)}`,
    remoteMcpLimits.tokenPerMinute,
    60 * 1000
  );
  if (!limit.allowed) return rateLimited(limit.retryAfterSeconds);
  if (
    !/^application\/x-www-form-urlencoded\s*(;|$)/i.test(
      request.headers.get("content-type") ?? ""
    )
  )
    return oauthError(
      "invalid_request",
      "Content-Type must be application/x-www-form-urlencoded."
    );
  const text = await boundedText(request, 8 * 1024);
  if (text === null)
    return oauthError("invalid_request", "Request is too large.", 413);
  const form = new URLSearchParams(text);
  const field = (name: string) => form.get(name) ?? undefined;
  const client = await findClient(field("client_id"));
  if (!client) return oauthError("invalid_client", "Unknown client.", 401);
  try {
    const grantType = field("grant_type");
    if (grantType === "authorization_code") {
      const code = field("code");
      const redirectUri = field("redirect_uri");
      const codeVerifier = field("code_verifier");
      if (!code || !redirectUri || !codeVerifier)
        throw new OAuthFailure(
          "invalid_request",
          "code, redirect_uri and code_verifier are required."
        );
      return oauthJson(
        await exchangeAuthorizationCode({
          code,
          clientId: client.id,
          redirectUri,
          codeVerifier,
          resource: field("resource"),
          expectedResource: urls.resource
        })
      );
    }
    if (grantType === "refresh_token") {
      const refreshToken = field("refresh_token");
      if (!refreshToken)
        throw new OAuthFailure("invalid_request", "refresh_token is required.");
      return oauthJson(
        await refreshGrant({ refreshToken, clientId: client.id })
      );
    }
    return oauthError("unsupported_grant_type", "Unsupported grant_type.");
  } catch (error) {
    if (error instanceof OAuthFailure) {
      logEvent("warn", "remote_mcp_token_rejected", { reason: error.code });
      return oauthError(error.code, error.message);
    }
    logEvent("error", "remote_mcp_token_error");
    return oauthError("server_error", "Token request failed.", 500);
  }
}
