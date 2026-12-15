/**
 * Remote MCP access (Phases 1 and 2). Everything under /mcp, /oauth/* and the OAuth
 * discovery documents is inert unless PERSONALHUB_REMOTE_MCP is exactly "true".
 * The flag is read from the server environment only and grants no authority.
 */
export const remoteMcpFlagName = "PERSONALHUB_REMOTE_MCP";

type Environment = Record<string, string | undefined>;

export function remoteMcpEnabled(env: Environment = process.env): boolean {
  return env[remoteMcpFlagName] === "true";
}

/**
 * The only redirect URI Claude's hosted apps use for connector sign-in.
 * Client registration rejects anything else, so a stranger cannot register a
 * client that receives authorization codes.
 */
export const allowedRedirectUris: readonly string[] = [
  "https://claude.ai/api/mcp/auth_callback"
];

/**
 * Data groups a grant may carry. "ping" is the synthetic probe. "today" and
 * "upcoming" are the only groups that read real data (Phase 2). A grant keeps
 * the groups it was approved with, so connectors approved before a group
 * existed never gain it without a new consent.
 */
export const toolGroups = [
  "ping",
  "today",
  "upcoming",
  "browse",
  "write"
] as const;
export type ToolGroup = (typeof toolGroups)[number];

/** Groups of a read-only approval. Never includes "browse" or "write". */
export const readGroups: readonly ToolGroup[] = ["ping", "today", "upcoming"];
/**
 * Groups of a write approval (Phase 3): everything a read approval has, plus
 * "browse" (search and get, with ids and full text, which writes need) and
 * "write" (create, update, complete and delete on every entity).
 */
export const writeGroups: readonly ToolGroup[] = [
  ...readGroups,
  "browse",
  "write"
];

export const remoteMcpWriteFlagName = "PERSONALHUB_REMOTE_MCP_WRITE";

/**
 * Second server-side gate for write access. Without it the consent page offers
 * read-only access only and write tools are never listed or run, even for a
 * grant that carries the "write" group.
 */
export function remoteMcpWriteEnabled(env: Environment = process.env): boolean {
  return remoteMcpEnabled(env) && env[remoteMcpWriteFlagName] === "true";
}

const minute = 60 * 1000;
const day = 24 * 60 * minute;

export const remoteMcpLimits = {
  authCodeTtlMs: minute,
  accessTokenTtlMs: 60 * minute,
  grantTtlMs: 90 * day,
  maxClients: 20,
  unusedClientTtlMs: day,
  maxRequestBytes: 64 * 1024,
  registerPerHour: 10,
  authorizePerMinute: 20,
  tokenPerMinute: 30,
  mcpPerMinutePerGrant: 120,
  mcpPerMinutePerAddress: 240
} as const;

/** Public https origin, for example https://personalhub.example.com, or null. */
export function publicOrigin(env: Environment = process.env): string | null {
  const value = env.PERSONALHUB_PUBLIC_ORIGIN;
  if (!value) return null;
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.origin !== value ||
      url.username ||
      url.password
    )
      return null;
    return url.origin;
  } catch {
    return null;
  }
}

export type RemoteMcpUrls = ReturnType<typeof remoteMcpUrls>;

export function remoteMcpUrls(origin: string) {
  return {
    origin,
    resource: `${origin}/mcp`,
    resourceMetadata: `${origin}/.well-known/oauth-protected-resource/mcp`,
    authorize: `${origin}/oauth/authorize`,
    token: `${origin}/oauth/token`,
    register: `${origin}/oauth/register`,
    revoke: `${origin}/oauth/revoke`
  };
}

/**
 * Resolves the feature gate for a request. Returns the URLs when the feature is
 * on and correctly configured, or null so the caller answers 404 and the
 * routes look absent.
 */
export function remoteMcpContext(env: Environment = process.env) {
  if (!remoteMcpEnabled(env)) return null;
  const origin = publicOrigin(env);
  return origin ? remoteMcpUrls(origin) : null;
}
