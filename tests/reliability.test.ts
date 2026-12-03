import { afterEach, describe, expect, it, vi } from "vitest";

const queryRaw = vi.fn();
vi.mock("@/lib/prisma", () => ({ prisma: { $queryRaw: queryRaw } }));

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  queryRaw.mockReset();
});

describe("health check", () => {
  it("reports ok when the database answers", async () => {
    queryRaw.mockResolvedValue([{ "?column?": 1 }]);
    const { GET } = await import("@/app/api/health/route");
    const response = await GET();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok" });
  });

  it("returns 503 quickly when the database hangs, without details", async () => {
    vi.useFakeTimers();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    queryRaw.mockReturnValue(new Promise(() => {}));
    const { GET } = await import("@/app/api/health/route");
    const pending = GET();
    await vi.advanceTimersByTimeAsync(3_000);
    const response = await pending;
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ status: "unavailable" });
    expect(log.mock.calls[0][0]).toContain('"errorType":"HealthTimeoutError"');
  });

  it("returns 503 when the database rejects", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    queryRaw.mockRejectedValue(new Error("connect ECONNREFUSED secret-host"));
    const { GET } = await import("@/app/api/health/route");
    const response = await GET();
    expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).not.toContain("secret");
  });
});

describe("server request error logging", () => {
  it("logs only safe, structured fields", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { onRequestError } = await import("@/instrumentation");
    const error = Object.assign(
      new TypeError("Cannot read owner@example.com password"),
      { digest: "1234567890" }
    );
    await onRequestError(
      error,
      {
        path: "/tasks?q=private+search",
        method: "POST",
        headers: { cookie: "personalhub_session=phs1.secret" }
      },
      {
        routerKind: "App Router",
        routePath: "/(protected)/tasks",
        routeType: "action",
        revalidateReason: undefined
      }
    );
    const entry = JSON.parse(log.mock.calls[0][0]);
    expect(entry).toMatchObject({
      level: "error",
      event: "server_request_error",
      errorType: "TypeError",
      digest: "1234567890",
      method: "POST",
      routePath: "/(protected)/tasks",
      routeType: "action"
    });
    const serialized = JSON.stringify(entry);
    for (const secret of ["owner@example.com", "private", "phs1", "password"])
      expect(serialized).not.toContain(secret);
  });

  it("logs guard rejections as warnings", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const { onRequestError } = await import("@/instrumentation");
    const { AuthError } = await import("@/lib/auth/errors");
    await onRequestError(
      new AuthError("UNAUTHORIZED", 401, "Authentication is required."),
      { path: "/", method: "POST", headers: {} },
      {
        routerKind: "App Router",
        routePath: "/",
        routeType: "action",
        revalidateReason: undefined
      }
    );
    expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({
      level: "warn",
      event: "server_request_rejected",
      errorType: "AuthError"
    });
  });
});
