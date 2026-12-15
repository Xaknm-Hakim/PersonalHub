import { beforeEach, describe, expect, it } from "vitest";
import {
  allowedRedirectUris,
  publicOrigin,
  remoteMcpContext,
  remoteMcpEnabled
} from "@/lib/remote-mcp/config";
import { codeChallengeFor, cleanClientName } from "@/lib/remote-mcp/oauth";
import {
  handleMessage,
  remoteTools,
  supportedProtocolVersions,
  type ToolCallRecord
} from "@/lib/remote-mcp/protocol";
import { rateLimit, resetRateLimits } from "@/lib/remote-mcp/rate-limit";
import { consentPage, escapeHtml } from "@/lib/remote-mcp/consent";
import { securityHeaders } from "@/lib/security/headers";

const on = {
  PERSONALHUB_REMOTE_MCP: "true",
  PERSONALHUB_PUBLIC_ORIGIN: "https://hub.example.test"
};

describe("remote MCP feature gate", () => {
  it("is on only for the exact value true", () => {
    expect(remoteMcpEnabled({})).toBe(false);
    for (const value of ["", "TRUE", "1", "yes", " true"])
      expect(remoteMcpEnabled({ PERSONALHUB_REMOTE_MCP: value })).toBe(false);
    expect(remoteMcpEnabled({ PERSONALHUB_REMOTE_MCP: "true" })).toBe(true);
  });

  it("needs a valid https origin even when the flag is on", () => {
    expect(remoteMcpContext({ PERSONALHUB_REMOTE_MCP: "true" })).toBeNull();
    for (const origin of [
      "http://hub.example.test",
      "https://hub.example.test/",
      "https://hub.example.test/path",
      "https://user:pw@hub.example.test",
      "not a url"
    ])
      expect(publicOrigin({ PERSONALHUB_PUBLIC_ORIGIN: origin })).toBeNull();
    expect(remoteMcpContext(on)).toMatchObject({
      resource: "https://hub.example.test/mcp",
      resourceMetadata:
        "https://hub.example.test/.well-known/oauth-protected-resource/mcp"
    });
    expect(remoteMcpContext({ ...on, PERSONALHUB_REMOTE_MCP: "false" })).toBe(
      null
    );
  });

  it("accepts only Claude's callback URL for registration", () => {
    expect(allowedRedirectUris).toEqual([
      "https://claude.ai/api/mcp/auth_callback"
    ]);
  });
});

describe("PKCE and client names", () => {
  it("matches the RFC 7636 S256 example", () => {
    expect(
      codeChallengeFor("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")
    ).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  });

  it("cleans client names for display", () => {
    expect(cleanClientName("<b>Claude</b>\u0007")).toBe("bClaude/b");
    expect(cleanClientName("")).toBe("Unnamed connector");
    expect(cleanClientName(42)).toBe("Unnamed connector");
    expect(cleanClientName("x".repeat(500))).toHaveLength(100);
  });
});

describe("remote MCP tools", () => {
  it("are all read-only, closed-world and idempotent", () => {
    expect(remoteTools.length).toBeGreaterThan(0);
    for (const tool of remoteTools)
      expect(tool.annotations).toEqual({
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false
      });
  });

  it("phase 1 exposes only the synthetic ping tool", () => {
    expect(remoteTools.map((tool) => tool.name)).toEqual(["ping"]);
    expect(remoteTools[0].run()).toMatch(/no PersonalHub data/);
  });
});

describe("MCP protocol handler", () => {
  const records: ToolCallRecord[] = [];
  const record = (entry: ToolCallRecord) => records.push(entry);
  beforeEach(() => records.splice(0));

  it("negotiates the protocol version", () => {
    const known = handleMessage(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-06-18" }
      },
      ["ping"],
      record
    );
    expect(known?.result).toMatchObject({ protocolVersion: "2025-06-18" });
    const unknown = handleMessage(
      {
        jsonrpc: "2.0",
        id: 2,
        method: "initialize",
        params: { protocolVersion: "1999-01-01" }
      },
      ["ping"],
      record
    );
    expect(unknown?.result).toMatchObject({
      protocolVersion: supportedProtocolVersions[0],
      capabilities: { tools: { listChanged: false } }
    });
  });

  it("lists only tools in the grant's groups, without internals", () => {
    const listed = handleMessage(
      { jsonrpc: "2.0", id: 3, method: "tools/list" },
      ["ping"],
      record
    );
    const tools = (listed?.result as { tools: Record<string, unknown>[] })
      .tools;
    expect(tools.map((tool) => tool.name)).toEqual(["ping"]);
    expect(tools[0]).not.toHaveProperty("run");
    expect(tools[0]).not.toHaveProperty("group");
    const none = handleMessage(
      { jsonrpc: "2.0", id: 4, method: "tools/list" },
      [],
      record
    );
    expect((none?.result as { tools: unknown[] }).tools).toEqual([]);
  });

  it("calls ping, and refuses unknown tools and tools outside the grant", () => {
    const call = (name: string, groups: string[]) =>
      handleMessage(
        {
          jsonrpc: "2.0",
          id: 5,
          method: "tools/call",
          params: { name, arguments: {} }
        },
        groups,
        record
      );
    expect(call("ping", ["ping"])?.result).toMatchObject({
      content: [{ type: "text" }]
    });
    expect(call("ping", [])?.error?.code).toBe(-32602);
    expect(call("delete_everything", ["ping"])?.error?.code).toBe(-32602);
  });

  it("treats a message without an id as a notification", () => {
    expect(
      handleMessage(
        { jsonrpc: "2.0", method: "notifications/initialized" },
        [],
        record
      )
    ).toBeNull();
  });

  it("rejects malformed messages and unknown methods", () => {
    expect(
      handleMessage({ id: 1, method: "ping" }, [], record)?.error?.code
    ).toBe(-32600);
    expect(
      handleMessage({ jsonrpc: "2.0", id: {}, method: "ping" }, [], record)
        ?.error?.code
    ).toBe(-32600);
    expect(
      handleMessage(
        { jsonrpc: "2.0", id: 1, method: "resources/list" },
        [],
        record
      )?.error?.code
    ).toBe(-32601);
  });
});

describe("rate limiter", () => {
  beforeEach(resetRateLimits);
  it("allows up to the limit per window and then resets", () => {
    for (let i = 0; i < 3; i += 1)
      expect(rateLimit("k", 3, 1000, 10_000).allowed).toBe(true);
    const blocked = rateLimit("k", 3, 1000, 10_500);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(rateLimit("k", 3, 1000, 11_001).allowed).toBe(true);
    expect(rateLimit("other", 3, 1000, 10_500).allowed).toBe(true);
  });
});

describe("consent page and CSP", () => {
  it("escapes everything it prints", () => {
    expect(escapeHtml(`<a href="x">&'`)).toBe(
      "&lt;a href=&quot;x&quot;&gt;&amp;&#39;"
    );
    const html = consentPage('<script>alert(1)</script>"', {
      client_id: 'a"b',
      redirect_uri: "https://claude.ai/api/mcp/auth_callback",
      response_type: "code",
      code_challenge: "x",
      code_challenge_method: "S256",
      state: "<s>",
      resource: "r"
    });
    expect(html).not.toContain("<script>");
    expect(html).toContain("read-only");
    expect(html).toContain('value="a&quot;b"');
  });

  it("widens form-action only when asked", () => {
    expect(securityHeaders("n", true)["Content-Security-Policy"]).toContain(
      "form-action 'self';"
    );
    expect(
      securityHeaders("n", true, { formActionExtra: ["https://claude.ai"] })[
        "Content-Security-Policy"
      ]
    ).toContain("form-action 'self' https://claude.ai;");
  });
});
