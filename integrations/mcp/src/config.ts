/**
 * Configuration comes only from the environment so credentials are never
 * written into source, arguments, or MCP client config files checked into Git.
 */

export const toolGroups = [
  "today",
  "upcoming",
  "tasks",
  "projects",
  "activity"
] as const;
export type ToolGroup = (typeof toolGroups)[number];

/** The smallest useful set: planning summaries only. */
export const defaultToolGroups: ToolGroup[] = ["today", "upcoming"];

export type AdapterConfig = {
  baseUrl: URL;
  token: string;
  tools: Set<ToolGroup>;
  timeoutMs: number;
  maxResponseBytes: number;
};

export const defaultMaxResponseBytes = 2 * 1024 * 1024;

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

const tokenPattern = /^phv1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{43}$/;
const loopbackHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);

function parseBaseUrl(value: string | undefined) {
  if (!value) throw new ConfigError("PERSONALHUB_API_URL is required.");
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ConfigError("PERSONALHUB_API_URL must be an absolute URL.");
  }
  if (url.username || url.password || url.search || url.hash)
    throw new ConfigError(
      "PERSONALHUB_API_URL must not contain credentials, a query, or a fragment."
    );
  const loopback = loopbackHosts.has(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback))
    throw new ConfigError(
      "PERSONALHUB_API_URL must use HTTPS (plain HTTP is allowed only for localhost)."
    );
  // Accept either the origin or the /api/v1 base and normalise to /api/v1/.
  const path = url.pathname.replace(/\/+$/, "");
  if (path === "" || path === "/") url.pathname = "/api/v1/";
  else if (path.endsWith("/api/v1")) url.pathname = `${path}/`;
  else
    throw new ConfigError(
      "PERSONALHUB_API_URL must be the PersonalHub origin or its /api/v1 base."
    );
  return url;
}

function parseTools(value: string | undefined) {
  if (!value?.trim()) return new Set(defaultToolGroups);
  const requested = value
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  const unknown = requested.filter(
    (item) => !(toolGroups as readonly string[]).includes(item)
  );
  if (unknown.length)
    throw new ConfigError(
      `PERSONALHUB_MCP_TOOLS has unknown tool groups: ${unknown.join(", ")}. Allowed: ${toolGroups.join(", ")}.`
    );
  return new Set(requested as ToolGroup[]);
}

function parseTimeout(value: string | undefined) {
  if (!value) return 10_000;
  const timeout = Number(value);
  if (!Number.isInteger(timeout) || timeout < 1_000 || timeout > 60_000)
    throw new ConfigError(
      "PERSONALHUB_API_TIMEOUT_MS must be an integer from 1000 to 60000."
    );
  return timeout;
}

function parseMaxResponseBytes(value: string | undefined) {
  if (!value) return defaultMaxResponseBytes;
  const bytes = Number(value);
  if (!Number.isInteger(bytes) || bytes < 64 * 1024 || bytes > 16 * 1024 * 1024)
    throw new ConfigError(
      "PERSONALHUB_API_MAX_RESPONSE_BYTES must be an integer from 65536 to 16777216."
    );
  return bytes;
}

export function loadConfig(
  env: Record<string, string | undefined> = process.env
): AdapterConfig {
  const token = env.PERSONALHUB_API_TOKEN?.trim();
  if (!token) throw new ConfigError("PERSONALHUB_API_TOKEN is required.");
  if (!tokenPattern.test(token))
    throw new ConfigError(
      "PERSONALHUB_API_TOKEN is not a PersonalHub API token (expected phv1.<id>.<secret>)."
    );
  return {
    baseUrl: parseBaseUrl(env.PERSONALHUB_API_URL?.trim()),
    token,
    tools: parseTools(env.PERSONALHUB_MCP_TOOLS),
    timeoutMs: parseTimeout(env.PERSONALHUB_API_TIMEOUT_MS?.trim()),
    maxResponseBytes: parseMaxResponseBytes(
      env.PERSONALHUB_API_MAX_RESPONSE_BYTES?.trim()
    )
  };
}
