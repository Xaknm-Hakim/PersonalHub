import { beforeEach, describe, expect, it } from "vitest";
import {
  allowedRedirectUris,
  toolGroups,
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
import { toRemoteItem } from "@/lib/remote-mcp/data";
import type { RemoteData } from "@/lib/remote-mcp/data";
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

const fakeData: RemoteData = {
  today: async () => ({ payload: { today: ["t"], overdue: [] }, count: 1 }),
  upcoming: async () => ({ payload: { upcoming: [] }, count: 0 })
};

describe("remote MCP tools", () => {
  it("marks read tools read-only and write tools as changing data", () => {
    expect(remoteTools.length).toBeGreaterThan(0);
    for (const tool of remoteTools) {
      expect(tool.annotations.openWorldHint).toBe(false);
      if (tool.group === "write") {
        expect(tool.annotations.readOnlyHint).toBe(false);
      } else {
        expect(tool.annotations).toEqual({
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false
        });
      }
    }
    expect(
      remoteTools.find((tool) => tool.name === "delete_item")!.annotations
        .destructiveHint
    ).toBe(true);
  });

  it("exposes the read tools, then browse, then write tools", () => {
    expect(remoteTools.map((tool) => tool.name)).toEqual([
      "ping",
      "get_today",
      "get_upcoming",
      "search",
      "get",
      "create_item",
      "update_item",
      "complete_item",
      "delete_item"
    ]);
    for (const tool of remoteTools)
      expect(tool.inputSchema.type).toBe("object");
  });

  it("maps every tool to a group a grant can carry", () => {
    for (const tool of remoteTools) expect(toolGroups).toContain(tool.group);
  });

  it("ping returns no PersonalHub data", async () => {
    const ping = remoteTools.find((tool) => tool.name === "ping")!;
    expect(
      (
        await ping.run(
          { data: fakeData, actor: { grantId: "g", clientName: "c" } },
          {}
        )
      ).text
    ).toMatch(/no PersonalHub data/);
  });
});

describe("remote data allow-list", () => {
  const planning = {
    id: "secret-id",
    entity: "task" as const,
    event: "due" as const,
    title: "Pay rent\u0000\nnow ",
    date: "2026-12-16",
    startDate: null,
    status: "todo",
    priority: "high",
    group: "Tasks" as const,
    href: "/tasks?edit=secret-id",
    closed: false,
    overdue: true,
    category: "PPD"
  };

  it("exposes only entity, event, title, dates, status, priority and overdue", () => {
    const item = toRemoteItem(planning);
    expect(Object.keys(item).sort()).toEqual(
      [
        "date",
        "entity",
        "event",
        "overdue",
        "priority",
        "startDate",
        "status",
        "title"
      ].sort()
    );
    expect(JSON.stringify(item)).not.toMatch(/secret-id|PPD|href|Tasks/);
  });

  it("cleans and caps titles", () => {
    expect(toRemoteItem(planning).title).toBe("Pay rent  now");
    expect(
      toRemoteItem({ ...planning, title: "x".repeat(500) }).title
    ).toHaveLength(200);
  });
});

describe("MCP protocol handler", () => {
  const records: ToolCallRecord[] = [];
  const record = (entry: ToolCallRecord) => records.push(entry);
  beforeEach(() => records.splice(0));
  const handle = (
    message: Parameters<typeof handleMessage>[0],
    groups: string[]
  ) => handleMessage(message, groups, record, fakeData);

  it("negotiates the protocol version", async () => {
    const known = await handle(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-06-18" }
      },
      ["ping"]
    );
    expect(known?.result).toMatchObject({ protocolVersion: "2025-06-18" });
    const unknown = await handle(
      {
        jsonrpc: "2.0",
        id: 2,
        method: "initialize",
        params: { protocolVersion: "1999-01-01" }
      },
      ["ping"]
    );
    expect(unknown?.result).toMatchObject({
      protocolVersion: supportedProtocolVersions[0],
      capabilities: { tools: { listChanged: false } }
    });
  });

  it("lists only tools in the grant's groups, without internals", async () => {
    const list = async (groups: string[]) =>
      (
        (await handle({ jsonrpc: "2.0", id: 3, method: "tools/list" }, groups))
          ?.result as { tools: Record<string, unknown>[] }
      ).tools;
    expect((await list(["ping"])).map((tool) => tool.name)).toEqual(["ping"]);
    expect(
      (await list(["ping", "today", "upcoming"])).map((tool) => tool.name)
    ).toEqual(["ping", "get_today", "get_upcoming"]);
    expect((await list(["today"])).map((tool) => tool.name)).toEqual([
      "get_today"
    ]);
    expect(await list([])).toEqual([]);
    const [tool] = await list(["ping"]);
    expect(tool).not.toHaveProperty("run");
    expect(tool).not.toHaveProperty("group");
  });

  it("calls tools only inside the grant, and refuses everything else", async () => {
    const call = (name: string, groups: string[]) =>
      handle(
        {
          jsonrpc: "2.0",
          id: 5,
          method: "tools/call",
          params: { name, arguments: {} }
        },
        groups
      );
    expect((await call("ping", ["ping"]))?.result).toMatchObject({
      content: [{ type: "text" }]
    });
    expect((await call("ping", []))?.error?.code).toBe(-32602);
    expect((await call("delete_everything", ["ping"]))?.error?.code).toBe(
      -32602
    );
    // A grant approved in Phase 1 (ping only) cannot read real data.
    expect((await call("get_today", ["ping"]))?.error?.code).toBe(-32602);
    expect((await call("get_upcoming", ["today"]))?.error?.code).toBe(-32602);
    const today = await call("get_today", ["today"]);
    expect(today?.result).toMatchObject({
      content: [{ type: "text", text: expect.stringContaining("overdue") }]
    });
    expect(records.find((entry) => entry.tool === "get_today")).toMatchObject({
      ok: true,
      items: 1
    });
  });

  it("hides internal errors from the client", async () => {
    const broken: RemoteData = {
      ...fakeData,
      today: async () => {
        throw new Error("connection to db-host:5432 refused");
      }
    };
    const response = await handleMessage(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "get_today" }
      },
      ["today"],
      record,
      broken
    );
    const text = JSON.stringify(response);
    expect(text).toContain("could not read");
    expect(text).not.toMatch(/db-host|5432|refused/);
    expect(records.at(-1)).toMatchObject({ tool: "get_today", ok: false });
  });

  it("treats a message without an id as a notification", async () => {
    expect(
      await handle({ jsonrpc: "2.0", method: "notifications/initialized" }, [])
    ).toBeNull();
  });

  it("rejects malformed messages and unknown methods", async () => {
    expect((await handle({ id: 1, method: "ping" }, []))?.error?.code).toBe(
      -32600
    );
    expect(
      (await handle({ jsonrpc: "2.0", id: {}, method: "ping" }, []))?.error
        ?.code
    ).toBe(-32600);
    expect(
      (await handle({ jsonrpc: "2.0", id: 1, method: "resources/list" }, []))
        ?.error?.code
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
