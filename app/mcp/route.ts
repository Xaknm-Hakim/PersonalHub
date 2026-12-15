import { NextResponse } from "next/server";
import { loginThrottleKeyFor } from "@/lib/security/client-ip";
import { logEvent } from "@/lib/logging";
import {
  remoteMcpContext,
  remoteMcpLimits,
  remoteMcpWriteEnabled
} from "@/lib/remote-mcp/config";
import { readControl } from "@/lib/remote-mcp/control";
import { verifyAccessToken } from "@/lib/remote-mcp/oauth";
import {
  handleMessage,
  type RpcMessage,
  type ToolCallRecord
} from "@/lib/remote-mcp/protocol";
import { rateLimit } from "@/lib/remote-mcp/rate-limit";
import { boundedText, featureOff } from "@/lib/remote-mcp/responses";

export const dynamic = "force-dynamic";

const baseHeaders = { "Cache-Control": "no-store" } as const;
const rpcError = (status: number, code: number, message: string) =>
  NextResponse.json(
    { jsonrpc: "2.0", id: null, error: { code, message } },
    { status, headers: baseHeaders }
  );

export async function POST(request: Request) {
  const urls = remoteMcpContext();
  if (!urls) return featureOff();
  const started = Date.now();

  const addressLimit = rateLimit(
    `mcp-ip:${loginThrottleKeyFor(request.headers)}`,
    remoteMcpLimits.mcpPerMinutePerAddress,
    60 * 1000
  );
  if (!addressLimit.allowed)
    return NextResponse.json(
      { error: "rate_limited" },
      {
        status: 429,
        headers: {
          ...baseHeaders,
          "Retry-After": String(addressLimit.retryAfterSeconds)
        }
      }
    );

  // Browsers always send Origin on cross-origin requests. Connectors calling
  // from Anthropic's servers do not, so only a present, foreign Origin is
  // refused (DNS-rebinding protection from the MCP transport rules).
  const origin = request.headers.get("origin");
  if (origin && origin !== "https://claude.ai" && origin !== urls.origin)
    return rpcError(403, -32000, "Origin not allowed.");

  const bearer = /^Bearer ([^ ]+)$/.exec(
    request.headers.get("authorization") ?? ""
  );
  const access = bearer ? await verifyAccessToken(bearer[1]) : null;
  if (!access) {
    logEvent("warn", "remote_mcp_unauthorized");
    return new NextResponse(null, {
      status: 401,
      headers: {
        ...baseHeaders,
        "WWW-Authenticate": `Bearer resource_metadata="${urls.resourceMetadata}", scope="read"`
      }
    });
  }

  // Kill switch: read from the database on every request, so a change in
  // Settings applies to the very next call with no redeploy.
  const control = await readControl();
  if (control.accessPaused) {
    logEvent("warn", "remote_mcp_paused", { grantId: access.grantId });
    return rpcError(403, -32000, "The owner has paused remote access.");
  }
  const writesAllowed =
    remoteMcpWriteEnabled() &&
    !control.writesPaused &&
    access.groups.includes("write");

  const grantLimit = rateLimit(
    `mcp-grant:${access.grantId}`,
    remoteMcpLimits.mcpPerMinutePerGrant,
    60 * 1000
  );
  if (!grantLimit.allowed)
    return NextResponse.json(
      { error: "rate_limited" },
      {
        status: 429,
        headers: {
          ...baseHeaders,
          "Retry-After": String(grantLimit.retryAfterSeconds)
        }
      }
    );

  const text = await boundedText(request, remoteMcpLimits.maxRequestBytes);
  if (text === null) return rpcError(413, -32600, "Request is too large.");
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return rpcError(400, -32700, "Parse error.");
  }

  const records: ToolCallRecord[] = [];
  const record = (entry: ToolCallRecord) => records.push(entry);
  const messages = Array.isArray(body) ? body : [body];
  if (!messages.length || messages.length > 10)
    return rpcError(400, -32600, "Invalid request.");
  const responses = (
    await Promise.all(
      messages.map((message) =>
        handleMessage(message as RpcMessage, access.groups, record, undefined, {
          writesAllowed,
          actor: { grantId: access.grantId, clientName: access.clientName }
        })
      )
    )
  ).filter((response) => response !== null);
  for (const entry of records)
    logEvent("info", "remote_mcp_request", {
      grantId: access.grantId,
      method: entry.method,
      tool: entry.tool,
      ok: entry.ok,
      items: entry.items,
      durationMs: Date.now() - started
    });
  if (!responses.length)
    return new NextResponse(null, { status: 202, headers: baseHeaders });
  return NextResponse.json(Array.isArray(body) ? responses : responses[0], {
    headers: baseHeaders
  });
}

const notAllowed = () =>
  new NextResponse(null, {
    status: 405,
    headers: { ...baseHeaders, Allow: "POST" }
  });

export function GET() {
  return remoteMcpContext() ? notAllowed() : featureOff();
}
export function DELETE() {
  return remoteMcpContext() ? notAllowed() : featureOff();
}
