import { afterEach, describe, expect, it, vi } from "vitest";
import {
  automaticSyncRetryDelayMs,
  startGoogleAutomaticSyncWorker,
  startGoogleAutomaticSyncWorkerIfConfigured,
  stopGoogleAutomaticSyncWorker
} from "@/services/integrations/google/auto-sync";
import {
  describeAutomaticSync,
  describeSyncError
} from "@/services/integrations/google/auto-sync-status";

const configured = {
  NODE_ENV: "production",
  PERSONALHUB_GOOGLE_CLIENT_ID: "client.apps.googleusercontent.com",
  PERSONALHUB_GOOGLE_CLIENT_SECRET: "secret",
  PERSONALHUB_INTEGRATION_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString(
    "base64"
  ),
  PERSONALHUB_PUBLIC_ORIGIN: "https://personalhub.example"
};

describe("automatic sync retry delay", () => {
  it("doubles from one minute and is capped at thirty minutes", () => {
    expect(
      [1, 2, 3, 4, 5, 6, 7, 50].map((n) => automaticSyncRetryDelayMs(n) / 1000)
    ).toEqual([60, 120, 240, 480, 960, 1800, 1800, 1800]);
  });
});

describe("automatic sync status text", () => {
  const base = {
    autoSyncEnabled: true,
    autoSyncFailureCount: 0,
    autoSyncRetryAt: null,
    syncLeaseExpiresAt: null,
    pending: 0
  };
  const now = new Date("2026-12-04T10:00:00Z");
  const later = new Date("2026-12-04T10:05:00Z");

  it("reports each state", () => {
    expect(describeAutomaticSync(base, now).state).toBe("up_to_date");
    expect(describeAutomaticSync({ ...base, pending: 2 }, now)).toEqual({
      state: "pending",
      label: "2 changes waiting to sync."
    });
    expect(
      describeAutomaticSync({ ...base, syncLeaseExpiresAt: later }, now).state
    ).toBe("syncing");
    expect(
      describeAutomaticSync(
        {
          ...base,
          pending: 1,
          autoSyncFailureCount: 3,
          autoSyncRetryAt: later
        },
        now
      )
    ).toEqual({
      state: "retrying",
      label: "1 change waiting. Retrying after 3 failed attempts."
    });
    expect(
      describeAutomaticSync(
        { ...base, pending: 1, autoSyncEnabled: false },
        now
      ).state
    ).toBe("paused");
  });

  it("maps error codes to safe owner-facing text", () => {
    expect(describeSyncError("REAUTHORIZATION_REQUIRED")).toMatch(/Reconnect/);
    expect(describeSyncError("anything-else")).toMatch(/Pending changes/);
  });
});

describe("automatic sync worker", () => {
  afterEach(() => {
    stopGoogleAutomaticSyncWorker();
    vi.useRealTimers();
  });

  it("polls on an interval, never overlaps ticks, and survives a failed tick", async () => {
    vi.useFakeTimers();
    let release!: () => void;
    const run = vi
      .fn<() => Promise<unknown>>()
      .mockRejectedValueOnce(new Error("database unavailable"))
      .mockImplementationOnce(
        () => new Promise((resolve) => (release = () => resolve(undefined)))
      )
      .mockResolvedValue(undefined);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      const state = startGoogleAutomaticSyncWorker({ intervalMs: 1_000, run });
      expect(startGoogleAutomaticSyncWorker({ intervalMs: 1_000, run })).toBe(
        state
      );
      await vi.advanceTimersByTimeAsync(1_000);
      expect(run).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(run).toHaveBeenCalledTimes(2);
      // The second run is still in flight: no further tick starts meanwhile.
      await vi.advanceTimersByTimeAsync(5_000);
      expect(run).toHaveBeenCalledTimes(2);
      release();
      await vi.advanceTimersByTimeAsync(1_000);
      expect(run).toHaveBeenCalledTimes(3);
    } finally {
      log.mockRestore();
    }
  });

  it("starts only in a configured, non-test, non-build server", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      expect(
        startGoogleAutomaticSyncWorkerIfConfigured({
          ...configured,
          NODE_ENV: "test"
        })
      ).toBeNull();
      expect(
        startGoogleAutomaticSyncWorkerIfConfigured({
          ...configured,
          NEXT_PHASE: "phase-production-build"
        })
      ).toBeNull();
      expect(
        startGoogleAutomaticSyncWorkerIfConfigured({
          ...configured,
          PERSONALHUB_GOOGLE_CLIENT_SECRET: undefined
        })
      ).toBeNull();
      expect(startGoogleAutomaticSyncWorkerIfConfigured(configured)).not.toBe(
        null
      );
    } finally {
      log.mockRestore();
    }
  });
});
