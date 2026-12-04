import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A fake Prisma whose interactive transaction records what the probe does.
const calls: { statements: string[]; options: unknown }[] = [];
let queryBehaviour: () => Promise<unknown> = async () => [{ ok: 1 }];
const transaction = vi.fn(
  async (
    callback: (tx: {
      $executeRawUnsafe: (sql: string) => Promise<number>;
      $queryRaw: () => Promise<unknown>;
    }) => Promise<unknown>,
    options: unknown
  ) => {
    const call = { statements: [] as string[], options };
    calls.push(call);
    return callback({
      $executeRawUnsafe: async (sql) => {
        call.statements.push(sql);
        return 0;
      },
      $queryRaw: () => queryBehaviour()
    });
  }
);
vi.mock("@/lib/prisma", () => ({ prisma: { $transaction: transaction } }));

beforeEach(() => {
  vi.resetModules();
  calls.length = 0;
  transaction.mockClear();
  queryBehaviour = async () => [{ ok: 1 }];
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("health check", () => {
  it("reports ok and bounds connection wait, statement time, and transaction time", async () => {
    const { GET } = await import("@/app/api/health/route");
    const { healthTimeouts } = await import("@/lib/health");
    const response = await GET();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok" });
    expect(calls).toHaveLength(1);
    expect(calls[0].statements).toEqual([
      `SET LOCAL statement_timeout = ${healthTimeouts.statementMs}`
    ]);
    expect(calls[0].options).toEqual({
      maxWait: healthTimeouts.acquireMs,
      timeout: healthTimeouts.transactionMs
    });
    expect(healthTimeouts.statementMs).toBeLessThan(
      healthTimeouts.transactionMs
    );
    expect(healthTimeouts.transactionMs).toBeLessThan(
      healthTimeouts.responseMs
    );
  });

  it("returns 503 promptly when the database hangs, without details", async () => {
    vi.useFakeTimers();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    queryBehaviour = () => new Promise(() => {});
    const { GET } = await import("@/app/api/health/route");
    const pending = GET();
    await vi.advanceTimersByTimeAsync(3_000);
    const response = await pending;
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ status: "unavailable" });
    expect(log.mock.calls[0][0]).toContain('"errorType":"HealthTimeoutError"');
  });

  it("shares one probe across concurrent and repeated checks during a stall", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});
    queryBehaviour = () => new Promise(() => {});
    const { GET } = await import("@/app/api/health/route");
    // Ten concurrent requests, then probes every second while still stalled.
    const responses = Array.from({ length: 10 }, () => GET());
    for (let second = 0; second < 9; second++) {
      responses.push(GET());
      await vi.advanceTimersByTimeAsync(1_000);
    }
    await vi.advanceTimersByTimeAsync(3_000);
    expect((await Promise.all(responses)).every((r) => r.status === 503)).toBe(
      true
    );
    // Without single flight this would be 19 pool connections.
    expect(transaction).toHaveBeenCalledTimes(1);
  });

  it("abandons a probe that never settles so later checks can recover", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});
    queryBehaviour = () => new Promise(() => {});
    const { GET } = await import("@/app/api/health/route");
    const first = GET();
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await first).status).toBe(503);
    queryBehaviour = async () => [{ ok: 1 }];
    expect((await GET()).status).toBe(200);
    expect(transaction).toHaveBeenCalledTimes(2);
  });

  it("pins at most two connections during a driver-level stall, then fails fast", async () => {
    vi.useFakeTimers();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    // Each probe's query hangs until the test releases it, like a half-open
    // socket that neither the database nor the query engine answers.
    const releases: (() => void)[] = [];
    queryBehaviour = () =>
      new Promise((resolve) => releases.push(() => resolve([{ ok: 1 }])));
    const { GET } = await import("@/app/api/health/route");

    // A long stall: health is polled every 10 s for two minutes.
    for (let poll = 0; poll < 12; poll++) {
      const response = GET();
      await vi.advanceTimersByTimeAsync(10_000);
      expect((await response).status).toBe(503);
    }
    // Without the cap this would be 12 transactions holding 12 connections.
    expect(transaction).toHaveBeenCalledTimes(2);
    expect(logged.mock.calls.flat().join("\n")).toContain(
      "HealthProbeStuckError"
    );

    // Once a stuck probe settles, checks probe again and recover.
    await vi.advanceTimersByTimeAsync(0);
    releases[0]();
    await vi.advanceTimersByTimeAsync(0);
    queryBehaviour = async () => [{ ok: 1 }];
    expect((await GET()).status).toBe(200);
    expect(transaction).toHaveBeenCalledTimes(3);
  });

  it("returns 503 when the database rejects, then probes afresh", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    queryBehaviour = async () => {
      throw new Error("connect ECONNREFUSED secret-host");
    };
    const { GET } = await import("@/app/api/health/route");
    const response = await GET();
    expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).not.toContain("secret");
    queryBehaviour = async () => [{ ok: 1 }];
    expect((await GET()).status).toBe(200);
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
