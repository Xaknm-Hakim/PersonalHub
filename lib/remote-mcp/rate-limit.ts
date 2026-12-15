/**
 * Small in-memory fixed-window limiter for the remote MCP routes. PersonalHub
 * runs one app container, so process memory is enough; a restart resets the
 * windows, which is acceptable for abuse control. The Cloudflare rules in
 * docs/REMOTE-MCP.md add a second layer outside the app.
 */
type Window = { start: number; count: number };

const windows = new Map<string, Window>();
const maxKeys = 10_000;

export function rateLimit(
  key: string,
  limit: number,
  windowMs: number,
  now: number = Date.now()
): { allowed: boolean; retryAfterSeconds: number } {
  if (windows.size > maxKeys) {
    for (const [name, entry] of windows)
      if (now - entry.start >= windowMs) windows.delete(name);
    if (windows.size > maxKeys) windows.clear();
  }
  const current = windows.get(key);
  if (!current || now - current.start >= windowMs) {
    windows.set(key, { start: now, count: 1 });
    return { allowed: true, retryAfterSeconds: 0 };
  }
  current.count += 1;
  if (current.count > limit)
    return {
      allowed: false,
      retryAfterSeconds: Math.max(
        1,
        Math.ceil((current.start + windowMs - now) / 1000)
      )
    };
  return { allowed: true, retryAfterSeconds: 0 };
}

export function resetRateLimits() {
  windows.clear();
}
