import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { securityHeaders } from "@/lib/security/headers";
import { remoteMcpEnabled } from "@/lib/remote-mcp/config";

export function proxy(request: NextRequest) {
  const nonce = randomBytes(16).toString("base64");
  const trustProxy = process.env.PERSONALHUB_TRUST_PROXY === "true";
  const forwardedHttps =
    trustProxy && request.headers.get("x-forwarded-proto") === "https";
  const secureProduction =
    process.env.NODE_ENV === "production" &&
    (request.nextUrl.protocol === "https:" || forwardedHttps);
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  for (const [name, value] of Object.entries(
    securityHeaders(nonce, secureProduction, {
      // Chrome applies form-action to the redirect after a form POST. Only the
      // remote MCP consent page redirects to Claude's callback.
      formActionExtra:
        request.nextUrl.pathname === "/oauth/authorize" && remoteMcpEnabled()
          ? ["https://claude.ai"]
          : []
    })
  ))
    response.headers.set(name, value);
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"]
};
