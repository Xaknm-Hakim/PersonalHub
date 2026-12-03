import { createHash } from "node:crypto";
import { isIP } from "node:net";

/**
 * Where the client address used for abuse controls comes from.
 *
 * - `direct`: proxy headers are ignored; every request shares one bucket.
 * - `x-forwarded-for`: the right-most entry, i.e. the address appended by the
 *   single trusted proxy in front of the app. Left-most entries are supplied by
 *   the client and are never trusted.
 * - `cf-connecting-ip`: Cloudflare's single-address header. Use it only when
 *   the app is reachable exclusively through Cloudflare (for example via a
 *   Cloudflare Tunnel with no published origin port).
 */
export type ClientIpSource = "direct" | "x-forwarded-for" | "cf-connecting-ip";

export const clientIpHeaders = ["x-forwarded-for", "cf-connecting-ip"] as const;

type Environment = Record<string, string | undefined>;

export function clientIpSource(env: Environment = process.env): ClientIpSource {
  const configured = env.PERSONALHUB_CLIENT_IP_HEADER?.trim().toLowerCase();
  if (
    configured &&
    !(clientIpHeaders as readonly string[]).includes(configured)
  )
    throw new Error(
      "PERSONALHUB_CLIENT_IP_HEADER must be x-forwarded-for or cf-connecting-ip."
    );
  if (env.PERSONALHUB_TRUST_PROXY !== "true") return "direct";
  return (configured as ClientIpSource | undefined) ?? "x-forwarded-for";
}

function validAddress(value: string | null | undefined) {
  const candidate = value?.trim();
  if (!candidate || candidate.length > 64) return null;
  return isIP(candidate) ? candidate : null;
}

/** Returns a syntactically valid client IP, or null when none can be trusted. */
export function resolveClientIp(headers: Headers, source: ClientIpSource) {
  if (source === "direct") return null;
  if (source === "cf-connecting-ip")
    return validAddress(headers.get("cf-connecting-ip"));
  // Headers.get joins repeated headers with ", ", so the last element is still
  // the value appended by the closest (trusted) proxy.
  const forwarded = headers.get("x-forwarded-for");
  if (!forwarded || forwarded.length > 2048) return null;
  const entries = forwarded.split(",");
  return validAddress(entries[entries.length - 1]);
}

function expandIpv6(address: string) {
  let value = address.toLowerCase().split("%")[0];
  const embeddedV4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(value);
  if (embeddedV4) {
    const octets = embeddedV4[1].split(".").map(Number);
    value =
      value.slice(0, -embeddedV4[1].length) +
      ((octets[0] << 8) | octets[1]).toString(16) +
      ":" +
      ((octets[2] << 8) | octets[3]).toString(16);
  }
  const [head, tail] = value.split("::");
  const headGroups = head ? head.split(":") : [];
  const tailGroups = tail ? tail.split(":") : [];
  const missing = value.includes("::")
    ? 8 - headGroups.length - tailGroups.length
    : 0;
  return [...headGroups, ...Array(missing).fill("0"), ...tailGroups].map(
    (group) => group.padStart(4, "0")
  );
}

/**
 * Groups addresses the way a single client usually holds them: one IPv4
 * address, or one IPv6 /64 (a single residential or cloud allocation). This
 * stops an IPv6 client from rotating through its own prefix to reset limits.
 */
export function throttleSubject(address: string) {
  if (isIP(address) === 4) return `v4:${address}`;
  const groups = expandIpv6(address);
  if (
    groups.slice(0, 5).every((group) => group === "0000") &&
    groups[5] === "ffff"
  ) {
    const high = parseInt(groups[6], 16);
    const low = parseInt(groups[7], 16);
    return `v4:${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
  }
  return `v6:${groups.slice(0, 4).join(":")}::/64`;
}

/** Stable, non-reversible login throttle key for a request. */
export function loginThrottleKeyFor(
  headers: Headers,
  env: Environment = process.env
) {
  const address = resolveClientIp(headers, clientIpSource(env));
  const subject = address ? throttleSubject(address) : "direct";
  return createHash("sha256").update(subject).digest("hex");
}

/**
 * Non-identifying facts about the proxy headers on a request, logged at login
 * so the owner can verify the trusted-proxy assumptions in production without
 * any client address being written to logs:
 *
 * - `forwardedEntries`: number of X-Forwarded-For entries. A normal browser
 *   request through Cloudflare should arrive with exactly 1. A value of 2 for
 *   ordinary traffic means another hop (for example cloudflared) appends its
 *   own address, and the right-most entry would then not be the client.
 * - `rightmostMatchesCfConnectingIp`: whether the right-most X-Forwarded-For
 *   entry equals CF-Connecting-IP. Through Cloudflare this should be `true`.
 *   `null` when either header is absent.
 */
export function clientIpDiagnostics(headers: Headers) {
  const forwarded = headers.get("x-forwarded-for");
  const entries = forwarded
    ? forwarded.split(",").filter((entry) => entry.trim())
    : [];
  const rightmost = validAddress(entries[entries.length - 1]);
  const cloudflare = validAddress(headers.get("cf-connecting-ip"));
  return {
    forwardedEntries: Math.min(entries.length, 99),
    hasCfConnectingIp: cloudflare !== null,
    rightmostMatchesCfConnectingIp:
      rightmost && cloudflare ? rightmost === cloudflare : null
  };
}
