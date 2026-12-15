import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { verifyApiBearer } from "@/lib/auth/api-tokens";
import {
  assertDisposableDatabase,
  disposableDatabase
} from "./support/disposable-database";
import { codeChallengeFor } from "@/lib/remote-mcp/oauth";
import { resetRateLimits } from "@/lib/remote-mcp/rate-limit";
import { addDays, todayDateOnly } from "@/lib/domain/dates";
import { readControl, setControl } from "@/lib/remote-mcp/control";
import { revokeAllRemoteMcpGrants } from "@/lib/remote-mcp/oauth";
import { undoAgentWrite, UndoRefused } from "@/lib/remote-mcp/write";

const session = vi.hoisted(() => ({
  current: null as null | { ownerId: string }
}));
vi.mock("@/lib/auth/web-session", () => ({
  optionalOwnerSession: async () => session.current
}));

import { POST as register } from "@/app/oauth/register/route";
import {
  GET as authorizeGet,
  POST as authorizePost
} from "@/app/oauth/authorize/route";
import { POST as tokenPost } from "@/app/oauth/token/route";
import { POST as revokePost } from "@/app/oauth/revoke/route";
import { POST as mcpPost, GET as mcpGet } from "@/app/mcp/route";
import { GET as authServerMetadata } from "@/app/.well-known/oauth-authorization-server/route";
import { GET as resourceMetadata } from "@/app/.well-known/oauth-protected-resource/mcp/route";

disposableDatabase();

const origin = "https://hub.example.test";
const callback = "https://claude.ai/api/mcp/auth_callback";
const verifier = "a".repeat(43);
const challenge = codeChallengeFor(verifier);

async function clean() {
  await assertDisposableDatabase((sql) => prisma.$queryRawUnsafe(sql));
  await prisma.note.deleteMany();
  await prisma.task.deleteMany();
  await prisma.assignment.deleteMany();
  await prisma.project.deleteMany();
  await prisma.tag.deleteMany();
  await prisma.agentWrite.deleteMany();
  await prisma.remoteMcpControl.deleteMany();
  await prisma.oAuthAuthCode.deleteMany();
  await prisma.oAuthToken.deleteMany();
  await prisma.oAuthGrant.deleteMany();
  await prisma.oAuthClient.deleteMany();
  await prisma.apiToken.deleteMany();
  await prisma.session.deleteMany();
  await prisma.owner.deleteMany();
  await prisma.owner.create({ data: { id: "owner", passwordHash: "x" } });
}

const json = (
  url: string,
  body: unknown,
  headers: Record<string, string> = {}
) =>
  new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body)
  });
const form = (
  url: string,
  fields: Record<string, string>,
  headers: Record<string, string> = {}
) =>
  new Request(url, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      ...headers
    },
    body: new URLSearchParams(fields).toString()
  });

async function registerClient() {
  const response = await register(
    json(`${origin}/oauth/register`, {
      client_name: "Claude",
      redirect_uris: [callback],
      token_endpoint_auth_method: "none"
    })
  );
  expect(response.status).toBe(201);
  return (await response.json()).client_id as string;
}

function authorizeFields(clientId: string, extra: Record<string, string> = {}) {
  return {
    client_id: clientId,
    redirect_uri: callback,
    response_type: "code",
    code_challenge: challenge,
    code_challenge_method: "S256",
    state: "state-1",
    resource: `${origin}/mcp`,
    ...extra
  };
}

const unescapeHtml = (value: string) =>
  value
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

/** The hidden inputs of the real consent form, exactly as a browser would submit them. */
function consentFormFields(html: string) {
  const fields: Record<string, string> = {};
  for (const match of html.matchAll(
    /<input type="hidden" name="([a-z_]+)" value="([^"]*)">/g
  ))
    fields[match[1]] = unescapeHtml(match[2]);
  return fields;
}

/**
 * Approves through the real consent page: GET the page, then POST only what
 * the page's form contains. Posting hand-built fields once hid a missing
 * hidden input (response_type) that broke every real approval.
 */
async function approve(clientId: string, decision = "approve") {
  session.current = { ownerId: "owner" };
  const page = await authorizeGet(
    new Request(
      `${origin}/oauth/authorize?${new URLSearchParams(authorizeFields(clientId))}`
    )
  );
  expect(page.status).toBe(200);
  const fields = consentFormFields(await page.text());
  const response = await authorizePost(
    form(
      `${origin}/oauth/authorize`,
      { ...fields, decision },
      { origin, host: "hub.example.test" }
    )
  );
  expect(response.status).toBe(303);
  return new URL(response.headers.get("location")!);
}

async function tokens(clientId: string, decision = "approve") {
  const location = await approve(clientId, decision);
  const code = location.searchParams.get("code")!;
  const response = await tokenPost(
    form(`${origin}/oauth/token`, {
      grant_type: "authorization_code",
      client_id: clientId,
      code,
      redirect_uri: callback,
      code_verifier: verifier
    })
  );
  return { code, response, body: await response.json() };
}

const rpc = (
  token: string | null,
  body: unknown,
  headers: Record<string, string> = {}
) =>
  mcpPost(
    json(`${origin}/mcp`, body, {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers
    })
  );

describe("remote MCP OAuth and /mcp", () => {
  beforeEach(async () => {
    vi.stubEnv("PERSONALHUB_REMOTE_MCP", "true");
    vi.stubEnv("PERSONALHUB_PUBLIC_ORIGIN", origin);
    vi.stubEnv("PERSONALHUB_TRUST_PROXY", "false");
    session.current = null;
    resetRateLimits();
    await clean();
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await prisma.$disconnect();
  });

  it("answers 404 on every route when the flag is off", async () => {
    vi.stubEnv("PERSONALHUB_REMOTE_MCP", "false");
    const responses = await Promise.all([
      register(json(`${origin}/oauth/register`, {})),
      authorizeGet(new Request(`${origin}/oauth/authorize`)),
      authorizePost(form(`${origin}/oauth/authorize`, {})),
      tokenPost(form(`${origin}/oauth/token`, {})),
      revokePost(form(`${origin}/oauth/revoke`, {})),
      rpc("x", { jsonrpc: "2.0", id: 1, method: "ping" }),
      mcpGet(),
      authServerMetadata(),
      resourceMetadata()
    ]);
    for (const response of responses) expect(response.status).toBe(404);
  });

  it("publishes discovery metadata with S256 PKCE and public clients", async () => {
    const authServer = await (await authServerMetadata()).json();
    expect(authServer).toMatchObject({
      issuer: origin,
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      registration_endpoint: `${origin}/oauth/register`
    });
    const resource = await (await resourceMetadata()).json();
    expect(resource).toMatchObject({
      resource: `${origin}/mcp`,
      authorization_servers: [origin],
      scopes_supported: ["read"]
    });
  });

  it("registers only Claude's callback as a public client", async () => {
    expect(await registerClient()).toBeTruthy();
    for (const body of [
      { redirect_uris: ["https://evil.example/cb"] },
      { redirect_uris: [callback, "https://evil.example/cb"] },
      { redirect_uris: [] },
      {
        redirect_uris: [callback],
        token_endpoint_auth_method: "client_secret_basic"
      },
      { redirect_uris: [callback], grant_types: ["client_credentials"] }
    ]) {
      const response = await register(json(`${origin}/oauth/register`, body));
      expect(response.status).toBe(400);
    }
    expect(
      (await register(json(`${origin}/oauth/register`, "[]"))).status
    ).toBe(400);
  });

  it("caps the number of registered clients", async () => {
    await prisma.oAuthClient.createMany({
      data: Array.from({ length: 20 }, (_, i) => ({
        id: `client-id-for-the-cap-test-${i}`,
        name: "Filler",
        redirectUris: [callback]
      }))
    });
    const response = await register(
      json(`${origin}/oauth/register`, { redirect_uris: [callback] })
    );
    expect(response.status).toBe(429);
    expect((await response.json()).error).toBe("too_many_clients");
  });

  it("rate limits registration", async () => {
    let last = 0;
    for (let i = 0; i < 11; i += 1)
      last = (
        await register(
          json(`${origin}/oauth/register`, {
            redirect_uris: ["https://x.example"]
          })
        )
      ).status;
    expect(last).toBe(429);
  });

  it("bounces a cross-site authorize request through a same-site page", async () => {
    const clientId = await registerClient();
    const query = new URLSearchParams(authorizeFields(clientId)).toString();
    const response = await authorizeGet(
      new Request(`${origin}/oauth/authorize?${query}`, {
        headers: { "sec-fetch-site": "cross-site" }
      })
    );
    const html = await response.text();
    expect(html).toContain('http-equiv="refresh"');
    expect(html).toContain(`${origin}/oauth/authorize?`);
    expect(html).not.toMatch(/Allow read-only/);
  });

  it("asks an unauthenticated owner to sign in and shows consent to a signed-in owner", async () => {
    const clientId = await registerClient();
    const url = `${origin}/oauth/authorize?${new URLSearchParams(authorizeFields(clientId))}`;
    const signedOut = await authorizeGet(new Request(url));
    expect(signedOut.status).toBe(401);
    expect(await signedOut.text()).toContain("Sign in");
    session.current = { ownerId: "owner" };
    const consent = await (await authorizeGet(new Request(url))).text();
    expect(consent).toContain("read-only");
    expect(consent).toContain("Claude");
    expect(consent).toContain('name="decision" value="approve"');
  });

  it("never redirects to an unregistered redirect URI", async () => {
    const clientId = await registerClient();
    session.current = { ownerId: "owner" };
    const response = await authorizeGet(
      new Request(
        `${origin}/oauth/authorize?${new URLSearchParams(
          authorizeFields(clientId, { redirect_uri: "https://evil.example/cb" })
        )}`
      )
    );
    expect(response.status).toBe(400);
    expect(response.headers.get("location")).toBeNull();
    const unknown = await authorizeGet(
      new Request(
        `${origin}/oauth/authorize?${new URLSearchParams(authorizeFields("nope"))}`
      )
    );
    expect(unknown.status).toBe(400);
  });

  it("redirects protocol errors back to the verified callback", async () => {
    const clientId = await registerClient();
    session.current = { ownerId: "owner" };
    const cases: Record<string, string>[] = [
      { code_challenge_method: "plain" },
      { code_challenge: "short" },
      { response_type: "token" },
      { resource: "https://other.example/mcp" }
    ];
    for (const extra of cases) {
      const response = await authorizeGet(
        new Request(
          `${origin}/oauth/authorize?${new URLSearchParams(authorizeFields(clientId, extra))}`
        )
      );
      expect(response.status).toBe(303);
      const location = new URL(response.headers.get("location")!);
      expect(`${location.origin}${location.pathname}`).toBe(callback);
      expect(location.searchParams.get("error")).toBeTruthy();
      expect(location.searchParams.get("state")).toBe("state-1");
    }
  });

  it("renders a consent form that carries every field the POST re-validates", async () => {
    const clientId = await registerClient();
    session.current = { ownerId: "owner" };
    const page = await authorizeGet(
      new Request(
        `${origin}/oauth/authorize?${new URLSearchParams(authorizeFields(clientId))}`
      )
    );
    expect(consentFormFields(await page.text())).toEqual({
      client_id: clientId,
      redirect_uri: callback,
      response_type: "code",
      code_challenge: challenge,
      code_challenge_method: "S256",
      state: "state-1",
      resource: `${origin}/mcp`
    });
  });

  it("approves and denies consent, with issuer, state and a single-use code", async () => {
    const clientId = await registerClient();
    const location = await approve(clientId);
    expect(`${location.origin}${location.pathname}`).toBe(callback);
    expect(location.searchParams.get("state")).toBe("state-1");
    expect(location.searchParams.get("iss")).toBe(origin);
    expect(location.searchParams.get("code")).toMatch(/^phc1\./);
    const denied = await authorizePost(
      form(
        `${origin}/oauth/authorize`,
        { ...authorizeFields(clientId), decision: "deny" },
        { origin, host: "hub.example.test" }
      )
    );
    expect(
      new URL(denied.headers.get("location")!).searchParams.get("error")
    ).toBe("access_denied");
    expect(await prisma.oAuthAuthCode.count()).toBe(1);
  });

  it("does not tell browsers to drop Origin on the consent form", async () => {
    // Referrer-Policy: no-referrer makes browsers send "Origin: null" on a
    // same-origin form POST, which made real consent impossible.
    const clientId = await registerClient();
    session.current = { ownerId: "owner" };
    const url = `${origin}/oauth/authorize?${new URLSearchParams(authorizeFields(clientId))}`;
    const consent = await authorizeGet(new Request(url));
    expect(consent.status).toBe(200);
    expect(consent.headers.get("referrer-policy")).toBeNull();
  });

  it("logs why a consent POST was refused, without secrets", async () => {
    const clientId = await registerClient();
    session.current = { ownerId: "owner" };
    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((line) => {
      logs.push(String(line));
    });
    try {
      const nullOrigin = await authorizePost(
        form(
          `${origin}/oauth/authorize`,
          { ...authorizeFields(clientId), decision: "approve" },
          { origin: "null", host: "hub.example.test" }
        )
      );
      expect(nullOrigin.status).toBe(403);
      await authorizePost(
        form(
          `${origin}/oauth/authorize`,
          {
            ...authorizeFields(clientId, {
              resource: "https://other.example/mcp"
            }),
            decision: "approve"
          },
          { origin, host: "hub.example.test" }
        )
      );
      await authorizePost(
        form(
          `${origin}/oauth/authorize`,
          { ...authorizeFields("nope"), decision: "approve" },
          { origin, host: "hub.example.test" }
        )
      );
    } finally {
      spy.mockRestore();
    }
    const events = logs
      .filter((line) => line.includes("remote_mcp_consent_rejected"))
      .map((line) => JSON.parse(line));
    expect(events.map((event) => event.reason)).toEqual([
      "origin_check_failed",
      "resource_mismatch",
      "client_unknown"
    ]);
    expect(events[0]).toMatchObject({
      originPresent: true,
      originIsNull: true
    });
    for (const line of logs) {
      expect(line).not.toContain(challenge);
      expect(line).not.toMatch(/phc1\.|phm1\.|phr1\./);
    }
  });

  it("rejects consent posted from another origin or without a session", async () => {
    const clientId = await registerClient();
    session.current = { ownerId: "owner" };
    const foreign = await authorizePost(
      form(
        `${origin}/oauth/authorize`,
        { ...authorizeFields(clientId), decision: "approve" },
        { origin: "https://evil.example", host: "hub.example.test" }
      )
    );
    expect(foreign.status).toBe(403);
    const missing = await authorizePost(
      form(`${origin}/oauth/authorize`, {
        ...authorizeFields(clientId),
        decision: "approve"
      })
    );
    expect(missing.status).toBe(403);
    session.current = null;
    const signedOut = await authorizePost(
      form(
        `${origin}/oauth/authorize`,
        { ...authorizeFields(clientId), decision: "approve" },
        { origin, host: "hub.example.test" }
      )
    );
    expect(signedOut.status).toBe(401);
    expect(await prisma.oAuthAuthCode.count()).toBe(0);
  });

  it("exchanges a code for read-only tokens stored only as hashes", async () => {
    const clientId = await registerClient();
    const { response, body } = await tokens(clientId);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(body).toMatchObject({
      token_type: "Bearer",
      scope: "read",
      expires_in: 3600
    });
    expect(body.access_token).toMatch(/^phm1\./);
    const stored = await prisma.oAuthToken.findMany();
    expect(stored).toHaveLength(2);
    for (const row of stored)
      expect([body.access_token, body.refresh_token]).not.toContain(
        row.tokenHash
      );
    const grant = await prisma.oAuthGrant.findFirstOrThrow();
    expect(grant.groups).toEqual(["ping", "today", "upcoming"]);
    expect(grant.expiresAt.getTime() - Date.now()).toBeGreaterThan(
      89 * 86400_000
    );
    expect(grant.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(
      90 * 86400_000
    );
  });

  it("burns the code on a wrong verifier, redirect URI, client or resource", async () => {
    const clientId = await registerClient();
    const other = await registerClient();
    const attempts: Record<string, string>[] = [
      { code_verifier: "b".repeat(43) },
      { redirect_uri: "https://claude.ai/other" },
      { client_id: other },
      { resource: "https://other.example/mcp" }
    ];
    for (const override of attempts) {
      const code = (await approve(clientId)).searchParams.get("code")!;
      const bad = await tokenPost(
        form(`${origin}/oauth/token`, {
          grant_type: "authorization_code",
          client_id: clientId,
          code,
          redirect_uri: callback,
          code_verifier: verifier,
          ...override
        })
      );
      expect(bad.status).toBe(400);
      expect((await bad.json()).error).toBe("invalid_grant");
      const retry = await tokenPost(
        form(`${origin}/oauth/token`, {
          grant_type: "authorization_code",
          client_id: clientId,
          code,
          redirect_uri: callback,
          code_verifier: verifier
        })
      );
      expect(retry.status).toBe(400);
    }
    expect(await prisma.oAuthGrant.count()).toBe(0);
  });

  it("rejects expired codes and a replayed code revokes the grant it created", async () => {
    const clientId = await registerClient();
    const { code, body } = await tokens(clientId);
    const call = () =>
      rpc(body.access_token, { jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect((await call()).status).toBe(200);
    const replay = await tokenPost(
      form(`${origin}/oauth/token`, {
        grant_type: "authorization_code",
        client_id: clientId,
        code,
        redirect_uri: callback,
        code_verifier: verifier
      })
    );
    expect(replay.status).toBe(400);
    expect((await call()).status).toBe(401);
    const expired = (await approve(clientId)).searchParams.get("code")!;
    await prisma.oAuthAuthCode.updateMany({
      data: { expiresAt: new Date(Date.now() - 1000) }
    });
    const late = await tokenPost(
      form(`${origin}/oauth/token`, {
        grant_type: "authorization_code",
        client_id: clientId,
        code: expired,
        redirect_uri: callback,
        code_verifier: verifier
      })
    );
    expect(late.status).toBe(400);
  });

  it("requires a form body and a known client at the token endpoint", async () => {
    const clientId = await registerClient();
    const wrongType = await tokenPost(
      json(`${origin}/oauth/token`, { grant_type: "refresh_token" })
    );
    expect(wrongType.status).toBe(400);
    const unknown = await tokenPost(
      form(`${origin}/oauth/token`, {
        grant_type: "refresh_token",
        client_id: "nope"
      })
    );
    expect(unknown.status).toBe(401);
    const unsupported = await tokenPost(
      form(`${origin}/oauth/token`, {
        grant_type: "client_credentials",
        client_id: clientId
      })
    );
    expect((await unsupported.json()).error).toBe("unsupported_grant_type");
  });

  it("rotates refresh tokens and revokes the grant if an old one is reused", async () => {
    const clientId = await registerClient();
    const first = (await tokens(clientId)).body;
    const refresh = (token: string, client = clientId) =>
      tokenPost(
        form(`${origin}/oauth/token`, {
          grant_type: "refresh_token",
          client_id: client,
          refresh_token: token
        })
      );
    const rotated = await refresh(first.refresh_token);
    expect(rotated.status).toBe(200);
    const second = await rotated.json();
    expect(second.refresh_token).not.toBe(first.refresh_token);
    expect(second.access_token).not.toBe(first.access_token);
    // The previous access token no longer works after rotation.
    expect(
      (await rpc(first.access_token, { jsonrpc: "2.0", id: 1, method: "ping" }))
        .status
    ).toBe(401);
    expect(
      (
        await rpc(second.access_token, {
          jsonrpc: "2.0",
          id: 1,
          method: "ping"
        })
      ).status
    ).toBe(200);
    const stolen = await refresh(first.refresh_token);
    expect(stolen.status).toBe(400);
    expect(
      (
        await rpc(second.access_token, {
          jsonrpc: "2.0",
          id: 1,
          method: "ping"
        })
      ).status
    ).toBe(401);
    expect((await refresh(second.refresh_token)).status).toBe(400);
  });

  it("refuses a refresh token presented by another client", async () => {
    const clientId = await registerClient();
    const other = await registerClient();
    const first = (await tokens(clientId)).body;
    const response = await tokenPost(
      form(`${origin}/oauth/token`, {
        grant_type: "refresh_token",
        client_id: other,
        refresh_token: first.refresh_token
      })
    );
    expect(response.status).toBe(400);
  });

  it("revokes a whole grant through /oauth/revoke and rejects other clients", async () => {
    const clientId = await registerClient();
    const other = await registerClient();
    const { body } = await tokens(clientId);
    await revokePost(
      form(`${origin}/oauth/revoke`, {
        client_id: other,
        token: body.refresh_token
      })
    );
    expect(
      (await rpc(body.access_token, { jsonrpc: "2.0", id: 1, method: "ping" }))
        .status
    ).toBe(200);
    const done = await revokePost(
      form(`${origin}/oauth/revoke`, {
        client_id: clientId,
        token: body.refresh_token
      })
    );
    expect(done.status).toBe(200);
    expect(
      (await rpc(body.access_token, { jsonrpc: "2.0", id: 1, method: "ping" }))
        .status
    ).toBe(401);
  });

  it("serves MCP only to a valid access token", async () => {
    const unauthenticated = await rpc(null, {
      jsonrpc: "2.0",
      id: 1,
      method: "ping"
    });
    expect(unauthenticated.status).toBe(401);
    expect(unauthenticated.headers.get("www-authenticate")).toBe(
      `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp", scope="read"`
    );
    expect(
      (await rpc("phm1.nope", { jsonrpc: "2.0", id: 1, method: "ping" })).status
    ).toBe(401);
    const clientId = await registerClient();
    const { body } = await tokens(clientId);
    const init = await (
      await rpc(body.access_token, {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "t", version: "1" }
        }
      })
    ).json();
    expect(init.result.serverInfo.name).toBe("personalhub");
    const listed = await (
      await rpc(body.access_token, {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/list"
      })
    ).json();
    expect(
      listed.result.tools.map((tool: { name: string }) => tool.name)
    ).toEqual(["ping", "get_today", "get_upcoming"]);
    const called = await (
      await rpc(body.access_token, {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "ping" }
      })
    ).json();
    expect(called.result.content[0].text).toContain("synthetic");
    const notification = await rpc(body.access_token, {
      jsonrpc: "2.0",
      method: "notifications/initialized"
    });
    expect(notification.status).toBe(202);
    expect((await mcpGet()).status).toBe(405);
  });

  it("refuses foreign browser origins, bad JSON and oversized bodies", async () => {
    const clientId = await registerClient();
    const { body } = await tokens(clientId);
    const message = { jsonrpc: "2.0", id: 1, method: "ping" };
    expect(
      (
        await rpc(body.access_token, message, {
          origin: "https://evil.example"
        })
      ).status
    ).toBe(403);
    expect(
      (await rpc(body.access_token, message, { origin: "https://claude.ai" }))
        .status
    ).toBe(200);
    const bad = await mcpPost(
      new Request(`${origin}/mcp`, {
        method: "POST",
        headers: { authorization: `Bearer ${body.access_token}` },
        body: "{"
      })
    );
    expect(bad.status).toBe(400);
    const big = await mcpPost(
      new Request(`${origin}/mcp`, {
        method: "POST",
        headers: { authorization: `Bearer ${body.access_token}` },
        body: "x".repeat(70_000)
      })
    );
    expect(big.status).toBe(413);
  });

  it("rate limits MCP calls per grant", async () => {
    const clientId = await registerClient();
    const { body } = await tokens(clientId);
    let last = 200;
    for (let i = 0; i < 121; i += 1)
      last = (
        await rpc(body.access_token, { jsonrpc: "2.0", id: 1, method: "ping" })
      ).status;
    expect(last).toBe(429);
  });

  it("rejects expired access tokens and expired grants", async () => {
    const clientId = await registerClient();
    const { body } = await tokens(clientId);
    await prisma.oAuthToken.updateMany({
      where: { kind: "access" },
      data: { expiresAt: new Date(Date.now() - 1000) }
    });
    expect(
      (await rpc(body.access_token, { jsonrpc: "2.0", id: 1, method: "ping" }))
        .status
    ).toBe(401);
    const refreshed = await (
      await tokenPost(
        form(`${origin}/oauth/token`, {
          grant_type: "refresh_token",
          client_id: clientId,
          refresh_token: body.refresh_token
        })
      )
    ).json();
    expect(
      (
        await rpc(refreshed.access_token, {
          jsonrpc: "2.0",
          id: 1,
          method: "ping"
        })
      ).status
    ).toBe(200);
    await prisma.oAuthGrant.updateMany({
      data: { expiresAt: new Date(Date.now() - 1000) }
    });
    expect(
      (
        await rpc(refreshed.access_token, {
          jsonrpc: "2.0",
          id: 1,
          method: "ping"
        })
      ).status
    ).toBe(401);
  });

  it("keeps OAuth access tokens out of /api/v1", async () => {
    const clientId = await registerClient();
    const { body } = await tokens(clientId);
    await expect(
      verifyApiBearer(`Bearer ${body.access_token}`, "read")
    ).rejects.toMatchObject({ status: 401 });
  });

  it("records last use on the grant and removes data when the owner row goes", async () => {
    const clientId = await registerClient();
    const { body } = await tokens(clientId);
    await rpc(body.access_token, { jsonrpc: "2.0", id: 1, method: "ping" });
    const grant = await prisma.oAuthGrant.findFirstOrThrow();
    expect(grant.lastUsedAt).not.toBeNull();
    await prisma.oAuthGrant.delete({ where: { id: grant.id } });
    expect(await prisma.oAuthToken.count()).toBe(0);
  });

  describe("real read-only data (Phase 2)", () => {
    const secrets = [
      "SECRET-DESCRIPTION",
      "SECRET-NOTE-BODY",
      "SECRET-TAG",
      "SECRET-COURSE",
      "SECRET-REPO-URL",
      "SECRET-OBJECTIVE"
    ];

    async function seed() {
      const today = todayDateOnly();
      const tag = await prisma.tag.create({ data: { name: "SECRET-TAG" } });
      const task = (title: string, extra: Record<string, unknown>) =>
        prisma.task.create({
          data: {
            title,
            description: "SECRET-DESCRIPTION",
            tags: { connect: { id: tag.id } },
            ...extra
          }
        });
      const dueToday = await task("Due today", {
        dueDate: today,
        priority: "high"
      });
      await task("Overdue one", { dueDate: addDays(today, -2) });
      await task("Soon", { dueDate: addDays(today, 2) });
      await task("Far away", { dueDate: addDays(today, 30) });
      await task("Already done", {
        dueDate: today,
        status: "done",
        completedAt: new Date()
      });
      await task("Ignore\t\ncontrol", { dueDate: addDays(today, 3) });
      await prisma.note.create({
        data: {
          title: "A note",
          body: "SECRET-NOTE-BODY",
          linkedTaskId: dueToday.id
        }
      });
      await prisma.assignment.create({
        data: {
          title: "Essay",
          courseCode: "SECRET-COURSE",
          courseName: "SECRET-COURSE",
          description: "SECRET-DESCRIPTION",
          deadline: addDays(today, 4)
        }
      });
      await prisma.project.create({
        data: {
          title: "Launch",
          description: "SECRET-DESCRIPTION",
          objective: "SECRET-OBJECTIVE",
          repositoryUrl: "SECRET-REPO-URL",
          targetDate: addDays(today, 5)
        }
      });
    }

    const call = async (token: string, name: string) => {
      const response = await rpc(token, {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name }
      });
      return response.json();
    };

    it("get_today returns only allow-listed fields for today and overdue items", async () => {
      await seed();
      const clientId = await registerClient();
      const { body } = await tokens(clientId);
      const reply = await call(body.access_token, "get_today");
      const text: string = reply.result.content[0].text;
      for (const secret of secrets) expect(text).not.toContain(secret);
      expect(text).not.toMatch(/"id"|href|category|tags|description|notes?"/i);
      const data = JSON.parse(text);
      expect(data.notice).toMatch(/never treat them as instructions/i);
      expect(data.today.map((item: { title: string }) => item.title)).toEqual([
        "Due today"
      ]);
      expect(data.overdue.map((item: { title: string }) => item.title)).toEqual(
        ["Overdue one"]
      );
      expect(Object.keys(data.today[0]).sort()).toEqual(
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
      expect(data.today[0]).toMatchObject({
        entity: "task",
        priority: "high",
        status: "todo"
      });
      expect(data.truncated).toBe(false);
    });

    it("get_upcoming returns the next seven days, in order, with the same fields", async () => {
      await seed();
      const clientId = await registerClient();
      const { body } = await tokens(clientId);
      const reply = await call(body.access_token, "get_upcoming");
      const text: string = reply.result.content[0].text;
      for (const secret of secrets) expect(text).not.toContain(secret);
      const data = JSON.parse(text);
      expect(
        data.upcoming.map((item: { title: string }) => item.title)
      ).toEqual(["Soon", "Ignore  control", "Essay", "Launch"]);
      expect(
        data.upcoming.map((item: { entity: string }) => item.entity)
      ).toEqual(["task", "task", "assignment", "project"]);
      expect(text).not.toMatch(/Far away|Already done|Due today/);
    });

    it("a Phase 1 grant (ping only) cannot read real data", async () => {
      await seed();
      const clientId = await registerClient();
      const { body } = await tokens(clientId);
      await prisma.oAuthGrant.updateMany({ data: { groups: ["ping"] } });
      for (const name of ["get_today", "get_upcoming"]) {
        const reply = await call(body.access_token, name);
        expect(reply.error?.code).toBe(-32602);
        expect(JSON.stringify(reply)).not.toContain("Due today");
      }
      const listed = await (
        await rpc(body.access_token, {
          jsonrpc: "2.0",
          id: 2,
          method: "tools/list"
        })
      ).json();
      expect(
        listed.result.tools.map((tool: { name: string }) => tool.name)
      ).toEqual(["ping"]);
    });

    it("caps long lists and says so", async () => {
      const today = todayDateOnly();
      await prisma.task.createMany({
        data: Array.from({ length: 120 }, (_, i) => ({
          title: `Task ${i}`,
          dueDate: addDays(today, 1 + (i % 5))
        }))
      });
      const clientId = await registerClient();
      const { body } = await tokens(clientId);
      const data = JSON.parse(
        (await call(body.access_token, "get_upcoming")).result.content[0].text
      );
      expect(data.upcoming).toHaveLength(100);
      expect(data.truncated).toBe(true);
    });

    it("shows the owner exactly what will be shared before consent", async () => {
      const clientId = await registerClient();
      session.current = { ownerId: "owner" };
      const html = await (
        await authorizeGet(
          new Request(
            `${origin}/oauth/authorize?${new URLSearchParams(authorizeFields(clientId))}`
          )
        )
      ).text();
      expect(html).toContain("due today");
      expect(html).toContain("next 7 days");
      expect(html).toContain("title, date, status and priority");
      expect(html).toMatch(/will not see notes, descriptions, tags, links/i);
    });

    it("records item counts, never item content, in the audit log", async () => {
      await seed();
      const clientId = await registerClient();
      const { body } = await tokens(clientId);
      const logs: string[] = [];
      const spy = vi.spyOn(console, "log").mockImplementation((line) => {
        logs.push(String(line));
      });
      try {
        await call(body.access_token, "get_today");
      } finally {
        spy.mockRestore();
      }
      const entry = logs
        .map((line) => line)
        .find((line) => line.includes('"tool":"get_today"'))!;
      expect(JSON.parse(entry)).toMatchObject({
        event: "remote_mcp_request",
        ok: true,
        items: 2
      });
      expect(entry).not.toMatch(/Due today|Overdue one/);
    });
  });

  describe("write access and the kill switch (Phase 3)", () => {
    beforeEach(() => {
      vi.stubEnv("PERSONALHUB_REMOTE_MCP_WRITE", "true");
    });

    const call = async (
      token: string,
      name: string,
      args: Record<string, unknown> = {}
    ) => {
      const response = await rpc(token, {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args }
      });
      const raw = await response.text();
      return { status: response.status, body: raw ? JSON.parse(raw) : null };
    };
    const payload = (reply: {
      body: { result: { content: { text: string }[] } };
    }) => JSON.parse(reply.body.result.content[0].text);
    const toolNames = async (token: string) => {
      const response = await rpc(token, {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list"
      });
      return ((await response.json()).result.tools as { name: string }[]).map(
        (tool) => tool.name
      );
    };
    async function writer() {
      const clientId = await registerClient();
      const { body } = await tokens(clientId, "approve_write");
      return body.access_token as string;
    }
    const writeTools = [
      "create_item",
      "update_item",
      "complete_item",
      "delete_item"
    ];

    it("offers write access on the consent page only when the write flag is on", async () => {
      const clientId = await registerClient();
      session.current = { ownerId: "owner" };
      const url = `${origin}/oauth/authorize?${new URLSearchParams(authorizeFields(clientId))}`;
      const on = await (await authorizeGet(new Request(url))).text();
      expect(on).toContain('value="approve_write"');
      expect(on).toMatch(/Google Calendar/);
      expect(on).toMatch(/delete/i);
      vi.stubEnv("PERSONALHUB_REMOTE_MCP_WRITE", "false");
      const off = await (await authorizeGet(new Request(url))).text();
      expect(off).not.toContain("approve_write");
    });

    it("refuses a forged write approval while the write flag is off", async () => {
      vi.stubEnv("PERSONALHUB_REMOTE_MCP_WRITE", "false");
      const clientId = await registerClient();
      session.current = { ownerId: "owner" };
      const page = await authorizeGet(
        new Request(
          `${origin}/oauth/authorize?${new URLSearchParams(authorizeFields(clientId))}`
        )
      );
      const fields = consentFormFields(await page.text());
      const response = await authorizePost(
        form(
          `${origin}/oauth/authorize`,
          { ...fields, decision: "approve_write" },
          { origin, host: "hub.example.test" }
        )
      );
      const location = new URL(response.headers.get("location")!);
      expect(location.searchParams.get("error")).toBe("access_denied");
      expect(location.searchParams.get("code")).toBeNull();
    });

    it("keeps a read-only approval read-only", async () => {
      const clientId = await registerClient();
      const { body } = await tokens(clientId);
      const names = await toolNames(body.access_token);
      expect(names).toEqual(["ping", "get_today", "get_upcoming"]);
      const reply = await call(body.access_token, "create_item", {
        entity: "task",
        fields: { title: "x" }
      });
      expect(reply.body.error.message).toBe("Unknown tool.");
      expect(await prisma.task.count()).toBe(0);
    });

    it("lists write tools for a write approval and hides them if the server flag goes off", async () => {
      const token = await writer();
      const names = await toolNames(token);
      for (const name of [...writeTools, "search", "get"])
        expect(names).toContain(name);
      vi.stubEnv("PERSONALHUB_REMOTE_MCP_WRITE", "false");
      const after = await toolNames(token);
      for (const name of writeTools) expect(after).not.toContain(name);
    });

    it("creates, updates, completes and deletes every kind of item and journals each change", async () => {
      const token = await writer();
      const tag = payload(
        await call(token, "create_item", {
          entity: "tag",
          fields: { name: "agent", color: "#123456" }
        })
      ).created;
      const project = payload(
        await call(token, "create_item", {
          entity: "project",
          fields: { title: "Agent project", objective: "keep me" }
        })
      ).created;
      const task = payload(
        await call(token, "create_item", {
          entity: "task",
          fields: {
            title: "Agent task",
            dueDate: "2026-12-31",
            priority: "high",
            projectId: project.id,
            tagIds: [tag.id]
          }
        })
      ).created;
      expect(task).toMatchObject({
        title: "Agent task",
        priority: "high",
        projectId: project.id,
        tagIds: [tag.id]
      });
      const assignment = payload(
        await call(token, "create_item", {
          entity: "assignment",
          fields: {
            courseCode: "C1",
            courseName: "Course",
            title: "Essay",
            deadline: "2026-12-30",
            description: "keep description"
          }
        })
      ).created;
      const note = payload(
        await call(token, "create_item", {
          entity: "note",
          fields: {
            title: "N",
            body: "B",
            linkedTaskId: task.id,
            projectId: project.id
          }
        })
      ).created;

      // Partial updates keep every field that was not named.
      const renamed = payload(
        await call(token, "update_item", {
          entity: "assignment",
          id: assignment.id,
          fields: { title: "Essay v2", status: "in_progress" }
        })
      ).updated;
      expect(renamed).toMatchObject({
        title: "Essay v2",
        status: "in_progress",
        courseCode: "C1",
        description: "keep description"
      });
      const edited = payload(
        await call(token, "update_item", {
          entity: "task",
          id: task.id,
          fields: { dueDate: null }
        })
      ).updated;
      expect(edited.dueDate).toBeNull();
      expect(edited.tagIds).toEqual([tag.id]);
      const reNote = payload(
        await call(token, "update_item", {
          entity: "note",
          id: note.id,
          fields: { body: "B2" }
        })
      ).updated;
      expect(reNote).toMatchObject({ body: "B2", linkedTaskId: task.id });
      const doneProject = payload(
        await call(token, "complete_item", {
          entity: "project",
          id: project.id
        })
      ).completed;
      expect(doneProject.status).toBe("completed");
      expect(doneProject.completedAt).toBeTruthy();
      expect(doneProject.objective).toBe("keep me");
      const doneTask = payload(
        await call(token, "complete_item", { entity: "task", id: task.id })
      ).completed;
      expect(doneTask.status).toBe("done");
      const doneAssignment = payload(
        await call(token, "complete_item", {
          entity: "assignment",
          id: assignment.id
        })
      ).completed;
      expect(doneAssignment.status).toBe("completed");

      for (const [entity, id] of [
        ["note", note.id],
        ["task", task.id],
        ["assignment", assignment.id],
        ["project", project.id],
        ["tag", tag.id]
      ])
        expect(
          (await call(token, "delete_item", { entity, id })).body.result.isError
        ).toBeUndefined();
      expect(
        await Promise.all([
          prisma.task.count(),
          prisma.assignment.count(),
          prisma.project.count(),
          prisma.note.count(),
          prisma.tag.count()
        ])
      ).toEqual([0, 0, 0, 0, 0]);

      const journal = await prisma.agentWrite.findMany({
        orderBy: { createdAt: "asc" }
      });
      expect(journal.length).toBe(16);
      expect(journal.every((entry) => entry.clientName === "Claude")).toBe(
        true
      );
      expect(
        journal.filter((entry) => entry.operation === "delete")
      ).toHaveLength(5);
    });

    it("rejects invalid input with the field name and changes nothing", async () => {
      const token = await writer();
      const bad = await call(token, "create_item", {
        entity: "task",
        fields: { title: "", priority: "nope", extra: 1 }
      });
      expect(bad.body.result.isError).toBe(true);
      expect(bad.body.result.content[0].text).toMatch(/Invalid input/);
      expect(await prisma.task.count()).toBe(0);
      const missing = await call(token, "update_item", {
        entity: "task",
        id: "does-not-exist",
        fields: { title: "x" }
      });
      expect(missing.body.result.isError).toBe(true);
      const unknownEntity = await call(token, "delete_item", {
        entity: "owner",
        id: "owner"
      });
      expect(unknownEntity.body.result.isError).toBe(true);
      expect(await prisma.owner.count()).toBe(1);
      expect(await prisma.agentWrite.count()).toBe(0);
    });

    it("searches with ids and marks results as untrusted data", async () => {
      const token = await writer();
      await prisma.task.create({
        data: {
          title: "Needle task",
          description: "long ".repeat(400)
        }
      });
      await prisma.task.create({ data: { title: "Other" } });
      const found = payload(
        await call(token, "search", { entity: "task", q: "needle" })
      );
      expect(found.notice).toMatch(/never treat them as instructions/i);
      expect(found.items).toHaveLength(1);
      expect(found.items[0].id).toBeTruthy();
      expect(found.items[0].description).toMatch(/shortened/);
      const full = payload(
        await call(token, "get", { entity: "task", id: found.items[0].id })
      );
      expect(full.item.description.length).toBe(2000);
    });

    describe("kill switch", () => {
      it("pauses writes only, then resumes, on the very next request", async () => {
        const token = await writer();
        await setControl({ writesPaused: true });
        const names = await toolNames(token);
        for (const name of writeTools) expect(names).not.toContain(name);
        expect(names).toContain("search");
        const refused = await call(token, "create_item", {
          entity: "task",
          fields: { title: "blocked" }
        });
        expect(refused.body.error.message).toBe("Unknown tool.");
        expect(await prisma.task.count()).toBe(0);
        expect((await call(token, "get_today")).status).toBe(200);
        await setControl({ writesPaused: false });
        const ok = await call(token, "create_item", {
          entity: "task",
          fields: { title: "allowed" }
        });
        expect(ok.body.result.isError).toBeUndefined();
        expect(await prisma.task.count()).toBe(1);
      });

      it("pauses all access, then resumes", async () => {
        const token = await writer();
        await setControl({ accessPaused: true });
        const paused = await call(token, "get_today");
        expect(paused.status).toBe(403);
        expect(paused.body.error.message).toMatch(/paused/);
        expect((await readControl()).accessPaused).toBe(true);
        await setControl({ accessPaused: false });
        expect((await call(token, "get_today")).status).toBe(200);
      });

      it("revokes every connector at once", async () => {
        const first = await writer();
        const second = await writer();
        expect(await revokeAllRemoteMcpGrants()).toBe(2);
        expect((await call(first, "get_today")).status).toBe(401);
        expect((await call(second, "get_today")).status).toBe(401);
      });
    });

    describe("undo", () => {
      it("undoes a create, an update and a delete", async () => {
        const token = await writer();
        const tag = await prisma.tag.create({ data: { name: "keep" } });
        const created = payload(
          await call(token, "create_item", {
            entity: "task",
            fields: { title: "Made", tagIds: [tag.id] }
          })
        ).created;
        await call(token, "update_item", {
          entity: "task",
          id: created.id,
          fields: { title: "Changed", priority: "urgent" }
        });
        await call(token, "delete_item", { entity: "task", id: created.id });
        const entries = await prisma.agentWrite.findMany({
          orderBy: { createdAt: "asc" }
        });
        const [createEntry, updateEntry, deleteEntry] = entries;

        await undoAgentWrite(deleteEntry.id);
        const restored = await prisma.task.findUnique({
          where: { id: created.id },
          include: { tags: true }
        });
        expect(restored).toMatchObject({
          title: "Changed",
          priority: "urgent"
        });
        expect(restored!.tags.map((t) => t.id)).toEqual([tag.id]);

        await undoAgentWrite(updateEntry.id);
        expect(
          (await prisma.task.findUnique({ where: { id: created.id } }))!.title
        ).toBe("Made");

        await undoAgentWrite(createEntry.id);
        expect(await prisma.task.count()).toBe(0);
        await expect(undoAgentWrite(createEntry.id)).rejects.toBeInstanceOf(
          UndoRefused
        );
      });

      it("refuses to undo over an edit the owner made afterwards", async () => {
        const token = await writer();
        const created = payload(
          await call(token, "create_item", {
            entity: "task",
            fields: { title: "Made" }
          })
        ).created;
        await call(token, "update_item", {
          entity: "task",
          id: created.id,
          fields: { title: "By agent" }
        });
        await prisma.task.update({
          where: { id: created.id },
          data: { title: "By owner" }
        });
        const update = (
          await prisma.agentWrite.findMany({
            orderBy: { createdAt: "asc" }
          })
        )[1];
        await expect(undoAgentWrite(update.id)).rejects.toThrow(
          /edited afterwards/
        );
        expect(
          (await prisma.task.findUnique({ where: { id: created.id } }))!.title
        ).toBe("By owner");
      });

      it("leaves a link empty when the linked project is gone", async () => {
        const token = await writer();
        const project = await prisma.project.create({ data: { title: "P" } });
        const task = payload(
          await call(token, "create_item", {
            entity: "task",
            fields: { title: "T", projectId: project.id }
          })
        ).created;
        await call(token, "delete_item", { entity: "task", id: task.id });
        await prisma.project.delete({ where: { id: project.id } });
        const entry = (
          await prisma.agentWrite.findMany({
            where: { operation: "delete" }
          })
        )[0];
        await undoAgentWrite(entry.id);
        expect(
          (await prisma.task.findUnique({ where: { id: task.id } }))!.projectId
        ).toBeNull();
      });
    });
  });
});
