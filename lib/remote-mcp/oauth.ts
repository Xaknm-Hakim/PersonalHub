import { createHash, randomBytes } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { hashOpaqueToken, safelyEqualHex } from "@/lib/auth/crypto";
import { logEvent } from "@/lib/logging";
import {
  allowedRedirectUris,
  remoteMcpLimits,
  toolGroups,
  type ToolGroup
} from "@/lib/remote-mcp/config";

/** A failure with an OAuth error code that is safe to return to the client. */
export class OAuthFailure extends Error {
  constructor(
    public code:
      | "invalid_request"
      | "invalid_client"
      | "invalid_grant"
      | "invalid_client_metadata"
      | "invalid_redirect_uri"
      | "too_many_clients",
    message: string
  ) {
    super(message);
    this.name = "OAuthFailure";
  }
}

const newSecret = (prefix: string) =>
  `${prefix}.${randomBytes(32).toString("base64url")}`;

export const codeChallengeFor = (verifier: string) =>
  createHash("sha256").update(verifier, "ascii").digest("base64url");

const verifierPattern = /^[A-Za-z0-9\-._~]{43,128}$/;
const challengePattern = /^[A-Za-z0-9_-]{43}$/;
const clientIdPattern = /^[A-Za-z0-9_-]{16,64}$/;

export const isValidChallenge = (value: string) => challengePattern.test(value);

/** Strips control characters and caps length for display on the consent page. */
export function cleanClientName(value: unknown) {
  const text =
    typeof value === "string"
      ? value.replace(/[\u0000-\u001f\u007f<>]/g, "").trim()
      : "";
  return text.slice(0, 100) || "Unnamed connector";
}

export async function pruneRemoteMcpData(now = new Date()) {
  const unusedBefore = new Date(
    now.getTime() - remoteMcpLimits.unusedClientTtlMs
  );
  await prisma.oAuthAuthCode.deleteMany({ where: { expiresAt: { lt: now } } });
  await prisma.oAuthToken.deleteMany({ where: { expiresAt: { lt: now } } });
  await prisma.oAuthGrant.deleteMany({ where: { expiresAt: { lt: now } } });
  await prisma.oAuthClient.deleteMany({
    where: { createdAt: { lt: unusedBefore }, grants: { none: {} } }
  });
  await prisma.agentWrite.deleteMany({
    where: { createdAt: { lt: new Date(now.getTime() - 180 * 24 * 3600_000) } }
  });
}

export async function registerClient(metadata: unknown) {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata))
    throw new OAuthFailure(
      "invalid_client_metadata",
      "Registration must be a JSON object."
    );
  const body = metadata as Record<string, unknown>;
  const uris = body.redirect_uris;
  if (
    !Array.isArray(uris) ||
    uris.length < 1 ||
    uris.length > 3 ||
    !uris.every((uri) => typeof uri === "string")
  )
    throw new OAuthFailure(
      "invalid_redirect_uri",
      "redirect_uris must list one to three URIs."
    );
  if (!uris.every((uri) => allowedRedirectUris.includes(uri as string)))
    throw new OAuthFailure(
      "invalid_redirect_uri",
      "Only the Claude connector callback URL is accepted."
    );
  const method = body.token_endpoint_auth_method;
  if (method !== undefined && method !== "none")
    throw new OAuthFailure(
      "invalid_client_metadata",
      "Only public clients (token_endpoint_auth_method none) are supported."
    );
  const grantTypes = body.grant_types;
  if (
    grantTypes !== undefined &&
    (!Array.isArray(grantTypes) ||
      !grantTypes.every((type) =>
        ["authorization_code", "refresh_token"].includes(type as string)
      ))
  )
    throw new OAuthFailure(
      "invalid_client_metadata",
      "Unsupported grant_types."
    );
  const responseTypes = body.response_types;
  if (
    responseTypes !== undefined &&
    (!Array.isArray(responseTypes) ||
      !responseTypes.every((type) => type === "code"))
  )
    throw new OAuthFailure(
      "invalid_client_metadata",
      "Unsupported response_types."
    );

  await pruneRemoteMcpData();
  if ((await prisma.oAuthClient.count()) >= remoteMcpLimits.maxClients)
    throw new OAuthFailure(
      "too_many_clients",
      "Too many registered clients. Try again later."
    );
  const id = randomBytes(24).toString("base64url");
  const name = cleanClientName(body.client_name);
  const redirectUris = [...new Set(uris as string[])];
  const client = await prisma.oAuthClient.create({
    data: { id, name, redirectUris }
  });
  logEvent("info", "remote_mcp_client_registered", { clientId: client.id });
  return {
    client_id: client.id,
    client_id_issued_at: Math.floor(client.createdAt.getTime() / 1000),
    client_name: client.name,
    redirect_uris: client.redirectUris,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none"
  };
}

export async function findClient(clientId: string | null | undefined) {
  if (!clientId || !clientIdPattern.test(clientId)) return null;
  return prisma.oAuthClient.findUnique({ where: { id: clientId } });
}

export async function createAuthorizationCode(input: {
  clientId: string;
  ownerId: string;
  redirectUri: string;
  codeChallenge: string;
  groups: ToolGroup[];
  resource: string;
}) {
  const code = newSecret("phc1");
  await prisma.oAuthAuthCode.create({
    data: {
      codeHash: hashOpaqueToken(code),
      clientId: input.clientId,
      ownerId: input.ownerId,
      redirectUri: input.redirectUri,
      codeChallenge: input.codeChallenge,
      groups: input.groups,
      resource: input.resource,
      expiresAt: new Date(Date.now() + remoteMcpLimits.authCodeTtlMs)
    }
  });
  return code;
}

type Issued = {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  scope: "read";
};

async function issueTokens(grant: { id: string; expiresAt: Date }) {
  const access = newSecret("phm1");
  const refresh = newSecret("phr1");
  const accessExpires = new Date(
    Math.min(
      Date.now() + remoteMcpLimits.accessTokenTtlMs,
      grant.expiresAt.getTime()
    )
  );
  await prisma.oAuthToken.createMany({
    data: [
      {
        grantId: grant.id,
        kind: "access",
        tokenHash: hashOpaqueToken(access),
        expiresAt: accessExpires
      },
      {
        grantId: grant.id,
        kind: "refresh",
        tokenHash: hashOpaqueToken(refresh),
        expiresAt: grant.expiresAt
      }
    ]
  });
  const issued: Issued = {
    access_token: access,
    token_type: "Bearer",
    expires_in: Math.max(
      1,
      Math.round((accessExpires.getTime() - Date.now()) / 1000)
    ),
    refresh_token: refresh,
    scope: "read"
  };
  return issued;
}

export async function revokeGrant(grantId: string) {
  const result = await prisma.oAuthGrant.updateMany({
    where: { id: grantId, revokedAt: null },
    data: { revokedAt: new Date() }
  });
  await prisma.oAuthToken.deleteMany({ where: { grantId } });
  if (result.count) logEvent("info", "remote_mcp_grant_revoked", { grantId });
  return result.count > 0;
}

export async function exchangeAuthorizationCode(input: {
  code: string;
  clientId: string;
  redirectUri: string;
  codeVerifier: string;
  resource: string | undefined;
  expectedResource: string;
}) {
  const invalid = () =>
    new OAuthFailure(
      "invalid_grant",
      "The authorization code is invalid or expired."
    );
  if (!verifierPattern.test(input.codeVerifier))
    throw new OAuthFailure("invalid_request", "Invalid code_verifier.");
  const codeHash = hashOpaqueToken(input.code);
  const now = new Date();
  // The code is consumed before anything else is checked, so a guessed or
  // mismatched attempt burns it and a replay cannot win a race.
  const claimed = await prisma.oAuthAuthCode.updateMany({
    where: { codeHash, usedAt: null, expiresAt: { gt: now } },
    data: { usedAt: now }
  });
  const record = await prisma.oAuthAuthCode.findUnique({ where: { codeHash } });
  if (claimed.count !== 1 || !record) {
    if (record?.grantId) {
      // Replay of a code that already produced a grant: revoke that grant.
      await revokeGrant(record.grantId);
      logEvent("warn", "remote_mcp_code_reuse", { grantId: record.grantId });
    }
    throw invalid();
  }
  if (
    record.clientId !== input.clientId ||
    record.redirectUri !== input.redirectUri ||
    (input.resource !== undefined &&
      input.resource !== input.expectedResource) ||
    !safelyEqualHex(
      hashOpaqueToken(codeChallengeFor(input.codeVerifier)),
      hashOpaqueToken(record.codeChallenge)
    )
  )
    throw invalid();
  const grant = await prisma.oAuthGrant.create({
    data: {
      clientId: record.clientId,
      ownerId: record.ownerId,
      groups: record.groups,
      expiresAt: new Date(Date.now() + remoteMcpLimits.grantTtlMs)
    }
  });
  await prisma.oAuthAuthCode.update({
    where: { codeHash },
    data: { grantId: grant.id }
  });
  logEvent("info", "remote_mcp_grant_created", {
    grantId: grant.id,
    clientId: grant.clientId
  });
  return issueTokens(grant);
}

export async function refreshGrant(input: {
  refreshToken: string;
  clientId: string;
}) {
  const invalid = () =>
    new OAuthFailure("invalid_grant", "The refresh token is invalid.");
  const token = await prisma.oAuthToken.findUnique({
    where: { tokenHash: hashOpaqueToken(input.refreshToken) },
    include: { grant: true }
  });
  if (!token || token.kind !== "refresh") throw invalid();
  const { grant } = token;
  if (grant.clientId !== input.clientId) throw invalid();
  const now = new Date();
  if (token.usedAt) {
    // An already-rotated refresh token came back: assume it was stolen.
    await revokeGrant(grant.id);
    logEvent("warn", "remote_mcp_refresh_reuse", { grantId: grant.id });
    throw invalid();
  }
  if (grant.revokedAt || grant.expiresAt <= now || token.expiresAt <= now)
    throw invalid();
  const claimed = await prisma.oAuthToken.updateMany({
    where: { id: token.id, usedAt: null },
    data: { usedAt: now }
  });
  if (claimed.count !== 1) {
    await revokeGrant(grant.id);
    throw invalid();
  }
  await prisma.oAuthToken.deleteMany({
    where: { grantId: grant.id, kind: "access" }
  });
  return issueTokens(grant);
}

/** RFC 7009: revoking any token of a grant ends the whole grant. */
export async function revokeByToken(token: string, clientId: string) {
  const record = await prisma.oAuthToken.findUnique({
    where: { tokenHash: hashOpaqueToken(token) },
    include: { grant: true }
  });
  if (record && record.grant.clientId === clientId)
    await revokeGrant(record.grantId);
}

export type AccessContext = {
  grantId: string;
  clientName: string;
  ownerId: string;
  groups: string[];
};

export async function verifyAccessToken(
  token: string
): Promise<AccessContext | null> {
  if (!/^phm1\.[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const record = await prisma.oAuthToken.findUnique({
    where: { tokenHash: hashOpaqueToken(token) },
    include: { grant: { include: { client: { select: { name: true } } } } }
  });
  const now = new Date();
  if (
    !record ||
    record.kind !== "access" ||
    record.expiresAt <= now ||
    record.grant.revokedAt ||
    record.grant.expiresAt <= now
  )
    return null;
  const stale =
    !record.grant.lastUsedAt ||
    now.getTime() - record.grant.lastUsedAt.getTime() > 60_000;
  if (stale)
    await prisma.oAuthGrant.update({
      where: { id: record.grantId },
      data: { lastUsedAt: now }
    });
  return {
    grantId: record.grantId,
    clientName: record.grant.client.name,
    ownerId: record.grant.ownerId,
    groups: record.grant.groups.filter((group) =>
      (toolGroups as readonly string[]).includes(group)
    )
  };
}

export async function listRemoteMcpGrants() {
  return prisma.oAuthGrant.findMany({
    orderBy: { createdAt: "desc" },
    take: 50,
    select: {
      id: true,
      groups: true,
      createdAt: true,
      expiresAt: true,
      revokedAt: true,
      lastUsedAt: true,
      client: { select: { name: true } }
    }
  });
}

export async function revokeAllRemoteMcpGrants() {
  const now = new Date();
  const { count } = await prisma.oAuthGrant.updateMany({
    where: { revokedAt: null },
    data: { revokedAt: now }
  });
  await prisma.oAuthToken.deleteMany({});
  return count;
}
