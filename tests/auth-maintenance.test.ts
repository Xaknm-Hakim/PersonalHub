import { afterEach, describe, expect, it, vi } from "vitest";
import { pruneExpiredAuthStateQuietly } from "@/lib/auth/maintenance";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

const logged = () => vi.mocked(console.log).mock.calls.flat().join("\n");

describe("login-path auth cleanup", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function quietConsole() {
    vi.spyOn(console, "log").mockImplementation(() => {});
  }

  it("returns as soon as a fast cleanup finishes", async () => {
    quietConsole();
    const prune = vi.fn(async () => ({ sessions: 0, throttles: 0 }));
    await pruneExpiredAuthStateQuietly({ prune });
    expect(prune).toHaveBeenCalledTimes(1);
    expect(logged()).not.toContain("auth_state_prune_deferred");
  });

  it("waits at most the request budget for a slow cleanup", async () => {
    vi.useFakeTimers();
    quietConsole();
    let finish!: () => void;
    const prune = () => new Promise<void>((resolve) => (finish = resolve));
    let returned = false;
    const pending = pruneExpiredAuthStateQuietly({ budgetMs: 750, prune }).then(
      () => (returned = true)
    );
    await vi.advanceTimersByTimeAsync(749);
    expect(returned).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(returned).toBe(true);
    expect(logged()).toContain("auth_state_prune_deferred");
    // The run may finish later without affecting the request.
    finish();
  });

  it("never throws, including when a deferred run fails later", async () => {
    vi.useFakeTimers();
    quietConsole();
    let fail!: (error: Error) => void;
    const prune = () => new Promise<void>((_, reject) => (fail = reject));
    const pending = pruneExpiredAuthStateQuietly({ budgetMs: 100, prune });
    await vi.advanceTimersByTimeAsync(100);
    await expect(pending).resolves.toBeUndefined();
    fail(new Error("canceling statement due to statement timeout on db-host"));
    await vi.advanceTimersByTimeAsync(0);
    expect(logged()).toContain("auth_state_prune_failed");
    expect(logged()).not.toContain("db-host");

    await expect(
      pruneExpiredAuthStateQuietly({
        prune: async () => {
          throw new Error("boom");
        }
      })
    ).resolves.toBeUndefined();
  });
});
