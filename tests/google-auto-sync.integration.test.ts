import { randomBytes } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { POST as createTaskRoute } from "@/app/api/v1/tasks/route";
import { PATCH as patchTaskRoute } from "@/app/api/v1/tasks/[id]/route";
import { POST as completeTaskRoute } from "@/app/api/v1/tasks/[id]/complete/route";
import { POST as captureRoute } from "@/app/api/v1/capture/route";
import { bootstrapOwner } from "@/lib/auth/owner";
import { createApiToken } from "@/lib/auth/api-tokens";
import {
  completeTask,
  createTask,
  deleteTask,
  updateTask
} from "@/features/tasks/service";
import {
  createAssignment,
  deleteAssignment,
  updateAssignment
} from "@/features/assignments/service";
import { GoogleIntegrationError } from "@/services/integrations/google/client";
import {
  completeGoogleConnection,
  disconnectGoogle,
  runGoogleCalendarSync
} from "@/services/integrations/google/service";
import {
  runAutomaticGoogleSync,
  setGoogleAutomaticSync
} from "@/services/integrations/google/auto-sync";
import { withGoogleSyncLease } from "@/services/integrations/google/sync";
import { FakeGoogleCalendar } from "./support/fake-google-calendar";
import {
  assertDisposableDatabase,
  disposableDatabase
} from "./support/disposable-database";

disposableDatabase();
const encryptionKey = randomBytes(32).toString("base64");

let google: FakeGoogleCalendar;
let refresh: ReturnType<typeof vi.fn>;

const automatic = (now?: () => Date) =>
  runAutomaticGoogleSync({
    refreshAccessToken: refresh as never,
    calendarGateway: () => google,
    now
  });
const manual = () =>
  runGoogleCalendarSync({
    refreshAccessToken: refresh as never,
    calendarGateway: () => google
  });

/** Connected with the production defaults: automatic sync is off. */
async function connectWithDefaults() {
  await completeGoogleConnection("code", "verifier", {
    exchange: async () => ({ refreshToken: "refresh-token" })
  });
  return prisma.integration.findUniqueOrThrow({
    where: { provider: "google" }
  });
}

/** Connected with automatic synchronization turned on, as a user would. */
async function connect() {
  await connectWithDefaults();
  await setGoogleAutomaticSync(true);
  return integrationRow();
}

/** Connected with an initial full sync already done, so only new changes are pending. */
async function connectAndSettle() {
  const integration = await connect();
  expect(await automatic()).toBe("synced");
  expect(await prisma.calendarSyncChange.count()).toBe(0);
  return integration;
}

const pending = () =>
  prisma.calendarSyncChange.findMany({ orderBy: { revision: "asc" } });
const integrationRow = () =>
  prisma.integration.findUniqueOrThrow({ where: { provider: "google" } });

const assignmentInput = (overrides: Record<string, unknown> = {}) => ({
  courseCode: "CS101",
  courseName: "Systems",
  title: "Report",
  deadline: "2026-12-20",
  ...overrides
});

describe("automatic Google Calendar synchronization", () => {
  beforeEach(async () => {
    process.env.PERSONALHUB_GOOGLE_CLIENT_ID =
      "test-client.apps.googleusercontent.com";
    process.env.PERSONALHUB_GOOGLE_CLIENT_SECRET = "test-client-secret-value";
    process.env.PERSONALHUB_INTEGRATION_ENCRYPTION_KEY = encryptionKey;
    process.env.PERSONALHUB_PUBLIC_ORIGIN = "https://personalhub.example";
    await assertDisposableDatabase((sql) => prisma.$queryRawUnsafe(sql));
    await prisma.externalResource.deleteMany();
    await prisma.integration.deleteMany();
    await prisma.note.deleteMany();
    await prisma.task.deleteMany();
    await prisma.assignment.deleteMany();
    await prisma.calendarSyncChange.deleteMany();
    google = new FakeGoogleCalendar();
    refresh = vi.fn(async () => "access-token");
  });
  afterAll(async () => prisma.$disconnect());

  describe("change recording", () => {
    it("records each relevant task and assignment mutation in its own transaction", async () => {
      const task = await createTask({ title: "Write", dueDate: "2026-12-10" });
      const assignment = await createAssignment(assignmentInput());
      expect(
        (await pending()).map((row) => [row.entityType, row.entityId])
      ).toEqual([
        ["task", task.id],
        ["assignment", assignment.id]
      ]);

      const revision = async (id: string) =>
        (await prisma.calendarSyncChange.findFirst({
          where: { entityId: id }
        }))!.revision;
      let last = await revision(task.id);
      const expectBumped = async (id: string) => {
        const next = await revision(id);
        expect(next).toBeGreaterThan(last);
        last = next;
      };
      await updateTask(task.id, { title: "Write more" });
      await expectBumped(task.id);
      await updateTask(task.id, { dueDate: "2026-12-11" });
      await expectBumped(task.id);
      await completeTask(task.id);
      await expectBumped(task.id);
      await updateTask(task.id, { status: "todo" });
      await expectBumped(task.id);
      await updateTask(task.id, { dueDate: null });
      await expectBumped(task.id);
      await updateTask(task.id, { status: "cancelled" });
      await expectBumped(task.id);

      last = await revision(assignment.id);
      await updateAssignment(
        assignment.id,
        assignmentInput({ deadline: "2026-12-21" })
      );
      await expectBumped(assignment.id);
      await updateAssignment(
        assignment.id,
        assignmentInput({ deadline: "2026-12-21", status: "completed" })
      );
      await expectBumped(assignment.id);

      await deleteTask(task.id);
      await deleteAssignment(assignment.id);
      expect(await prisma.calendarSyncChange.count()).toBe(2);
    });

    it("ignores edits that cannot change the projection", async () => {
      const task = await createTask({ title: "Stable", dueDate: "2026-12-10" });
      const assignment = await createAssignment(assignmentInput());
      const before = await pending();
      await updateTask(task.id, { description: "notes", priority: "high" });
      await updateTask(task.id, { title: "Stable", dueDate: "2026-12-10" });
      await updateAssignment(
        assignment.id,
        assignmentInput({ description: "more detail", priority: "urgent" })
      );
      expect(await pending()).toEqual(before);
    });

    it("rolls a change record back with a failed source mutation", async () => {
      await expect(
        prisma.$transaction(async (tx) => {
          await tx.task.create({
            data: { title: "Never saved", dueDate: new Date("2026-12-10") }
          });
          throw new Error("abort");
        })
      ).rejects.toThrow("abort");
      expect(await prisma.calendarSyncChange.count()).toBe(0);
    });

    it("records changes made by API clients", async () => {
      await prisma.apiToken.deleteMany();
      await prisma.owner.deleteMany();
      await bootstrapOwner("correct horse battery staple");
      const token = await createApiToken({
        name: "Auto sync test",
        scopes: ["read", "write"]
      });
      const request = (url: string, method: string, body?: unknown) =>
        new Request(url, {
          method,
          headers: {
            authorization: `Bearer ${token.plaintext}`,
            "content-type": "application/json"
          },
          body: body === undefined ? undefined : JSON.stringify(body)
        });
      const created = await createTaskRoute(
        request("http://localhost/api/v1/tasks", "POST", {
          title: "From API",
          dueDate: "2026-12-12"
        })
      );
      const { data } = (await created.json()) as { data: { id: string } };
      const revisionOf = async () =>
        (
          await prisma.calendarSyncChange.findFirstOrThrow({
            where: { entityId: data.id }
          })
        ).revision;
      const first = await revisionOf();
      await patchTaskRoute(
        request(`http://localhost/api/v1/tasks/${data.id}`, "PATCH", {
          title: "Renamed from API"
        }),
        { params: Promise.resolve({ id: data.id }) }
      );
      const second = await revisionOf();
      expect(second).toBeGreaterThan(first);
      await completeTaskRoute(
        request(`http://localhost/api/v1/tasks/${data.id}/complete`, "POST"),
        { params: Promise.resolve({ id: data.id }) }
      );
      expect(await revisionOf()).toBeGreaterThan(second);
      await captureRoute(
        request("http://localhost/api/v1/capture", "POST", {
          title: "Captured",
          dueDate: "2026-12-13"
        })
      );
      expect(await prisma.calendarSyncChange.count()).toBe(2);
    });
  });

  describe("synchronization", () => {
    it("projects every relevant change automatically, without Sync Now", async () => {
      await connectAndSettle();
      const task = await createTask({ title: "Draft", dueDate: "2026-12-10" });
      const assignment = await createAssignment(assignmentInput());
      expect(await automatic()).toBe("synced");
      expect(google.eventFor(task.id)).toMatchObject({
        summary: "Task: Draft",
        startDate: "2026-12-10",
        endDate: "2026-12-11"
      });
      expect(google.eventFor(assignment.id)).toMatchObject({
        summary: "Assignment: Report",
        startDate: "2026-12-20",
        endDate: "2026-12-21"
      });

      await updateTask(task.id, { title: "Final", dueDate: "2026-12-31" });
      expect(await automatic()).toBe("synced");
      expect(google.eventFor(task.id)).toMatchObject({
        summary: "Task: Final",
        startDate: "2026-12-31",
        endDate: "2027-01-01"
      });

      await completeTask(task.id);
      await updateAssignment(
        assignment.id,
        assignmentInput({ status: "cancelled" })
      );
      expect(await automatic()).toBe("synced");
      expect(google.events.size).toBe(0);

      await updateTask(task.id, { status: "doing" });
      await updateAssignment(
        assignment.id,
        assignmentInput({ status: "in_progress" })
      );
      expect(await automatic()).toBe("synced");
      expect(google.events.size).toBe(2);

      await updateTask(task.id, { dueDate: null });
      expect(await automatic()).toBe("synced");
      expect(google.eventFor(task.id)).toBeUndefined();
      await updateTask(task.id, { dueDate: "2027-01-05" });
      expect(await automatic()).toBe("synced");
      expect(google.eventFor(task.id)?.startDate).toBe("2027-01-05");

      await deleteTask(task.id);
      await deleteAssignment(assignment.id);
      expect(await automatic()).toBe("synced");
      expect(google.events.size).toBe(0);
      expect(await prisma.externalResource.count()).toBe(0);
      expect(await prisma.calendarSyncChange.count()).toBe(0);
      expect((await integrationRow()).lastSuccessfulSyncAt).toBeInstanceOf(
        Date
      );
    });

    it("coalesces rapid changes into one projection per item", async () => {
      await connectAndSettle();
      const task = await createTask({ title: "v1", dueDate: "2026-12-10" });
      for (const title of ["v2", "v3", "v4"])
        await updateTask(task.id, { title });
      expect(await prisma.calendarSyncChange.count()).toBe(1);
      const before = google.requests;
      expect(await automatic()).toBe("synced");
      // calendar check + one upsert
      expect(google.requests - before).toBe(2);
      expect(google.eventFor(task.id)?.summary).toBe("Task: v4");
    });

    it("keeps a change that arrives during a run pending for the next run", async () => {
      await connectAndSettle();
      const task = await createTask({ title: "Before", dueDate: "2026-12-10" });
      google.beforeUpsert = async () => {
        google.beforeUpsert = undefined;
        await updateTask(task.id, { title: "During" });
      };
      expect(await automatic()).toBe("synced");
      expect(google.eventFor(task.id)?.summary).toBe("Task: Before");
      expect(await prisma.calendarSyncChange.count()).toBe(1);

      expect(await automatic()).toBe("synced");
      expect(google.eventFor(task.id)?.summary).toBe("Task: During");
      expect(await prisma.calendarSyncChange.count()).toBe(0);
    });

    it("keeps a change made during a full Sync Now pending", async () => {
      await connectAndSettle();
      const task = await createTask({ title: "Before", dueDate: "2026-12-10" });
      google.beforeUpsert = async () => {
        google.beforeUpsert = undefined;
        await updateTask(task.id, { title: "During" });
      };
      await manual();
      expect(await prisma.calendarSyncChange.count()).toBe(1);
      expect(await automatic()).toBe("synced");
      expect(google.eventFor(task.id)?.summary).toBe("Task: During");
    });

    it("settles changes that cannot affect Google without contacting it", async () => {
      await connectAndSettle();
      refresh.mockClear();
      const before = google.requests;
      await createTask({ title: "Undated" });
      const closed = await createTask({
        title: "Already done",
        dueDate: "2026-12-10",
        status: "done"
      });
      await deleteTask(closed.id);
      expect(await automatic()).toBe("settled");
      expect(refresh).not.toHaveBeenCalled();
      expect(google.requests).toBe(before);
      expect(await prisma.calendarSyncChange.count()).toBe(0);
    });

    it("makes no database or provider work when nothing is pending", async () => {
      await connectAndSettle();
      refresh.mockClear();
      expect(await automatic()).toBe("idle");
      expect(refresh).not.toHaveBeenCalled();
    });

    it("never touches unmanaged events in the dedicated calendar", async () => {
      await connectAndSettle();
      google.events.set("owner-event", {
        summary: "Dentist",
        startDate: "2026-12-10",
        endDate: "2026-12-11",
        localEntityType: "other",
        localEntityId: "other"
      });
      const task = await createTask({ title: "Mine", dueDate: "2026-12-10" });
      expect(await automatic()).toBe("synced");
      await deleteTask(task.id);
      expect(await automatic()).toBe("synced");
      expect([...google.events.keys()]).toEqual(["owner-event"]);
    });
  });

  describe("failure handling", () => {
    it("keeps failed changes pending and retries with bounded backoff", async () => {
      await connectAndSettle();
      const task = await createTask({ title: "Retry", dueDate: "2026-12-10" });
      const start = Date.now();
      let clock = start;
      const now = () => new Date(clock);

      google.failUpserts = 1;
      expect(await automatic(now)).toBe("failed");
      expect(await prisma.calendarSyncChange.count()).toBe(1);
      let row = await integrationRow();
      expect(row.autoSyncFailureCount).toBe(1);
      expect(row.autoSyncRetryAt?.getTime()).toBe(start + 60_000);
      expect(row.lastSyncErrorCode).toBe("SYNC_ITEM_FAILED");

      refresh.mockClear();
      clock = start + 30_000;
      expect(await automatic(now)).toBe("backing_off");
      expect(refresh).not.toHaveBeenCalled();

      clock = start + 61_000;
      google.failUpserts = 1;
      expect(await automatic(now)).toBe("failed");
      row = await integrationRow();
      expect(row.autoSyncFailureCount).toBe(2);
      expect(row.autoSyncRetryAt?.getTime()).toBe(clock + 120_000);

      clock += 121_000;
      expect(await automatic(now)).toBe("synced");
      row = await integrationRow();
      expect(row).toMatchObject({
        autoSyncFailureCount: 0,
        autoSyncRetryAt: null,
        lastSyncErrorCode: null
      });
      expect(google.eventFor(task.id)?.summary).toBe("Task: Retry");
      expect(await prisma.calendarSyncChange.count()).toBe(0);
    });

    it("does not duplicate an event whose Google write succeeded before a failure", async () => {
      await connectAndSettle();
      const task = await createTask({ title: "Once", dueDate: "2026-12-10" });
      google.failAfterUpsert = 1;
      expect(await automatic()).toBe("failed");
      await prisma.integration.updateMany({ data: { autoSyncRetryAt: null } });
      expect(await automatic()).toBe("synced");
      await manual();
      expect(google.events.size).toBe(1);
      expect(google.inserts).toBe(1);
      expect(await prisma.externalResource.count()).toBe(1);
      expect(google.eventFor(task.id)?.summary).toBe("Task: Once");
    });

    it("recovers pending changes and an abandoned lease after a restart", async () => {
      const integration = await connectAndSettle();
      const task = await createTask({
        title: "Survives",
        dueDate: "2026-12-10"
      });
      // A crashed process leaves its lease behind; nothing is held in memory.
      await prisma.integration.update({
        where: { id: integration.id },
        data: {
          syncLeaseId: "crashed-process",
          syncLeaseExpiresAt: new Date(Date.now() + 60_000)
        }
      });
      expect(await automatic()).toBe("busy");
      expect(await prisma.calendarSyncChange.count()).toBe(1);
      await prisma.integration.update({
        where: { id: integration.id },
        data: { syncLeaseExpiresAt: new Date(Date.now() - 1_000) }
      });
      expect(await automatic()).toBe("synced");
      expect(google.eventFor(task.id)?.summary).toBe("Task: Survives");
    });

    it("stops provider requests when disconnected and resumes after reconnect", async () => {
      await connectAndSettle();
      await disconnectGoogle(async () => true);
      refresh.mockClear();
      const before = google.requests;
      const task = await createTask({
        title: "Offline",
        dueDate: "2026-12-10"
      });
      for (let attempt = 0; attempt < 3; attempt += 1)
        expect(await automatic()).toBe("not_connected");
      expect(refresh).not.toHaveBeenCalled();
      expect(google.requests).toBe(before);
      expect(await prisma.calendarSyncChange.count()).toBe(1);

      await connect();
      expect(await automatic()).toBe("synced");
      expect(google.eventFor(task.id)?.summary).toBe("Task: Offline");
    });

    it("requires owner reconnection after authorization expires", async () => {
      await connectAndSettle();
      await createTask({ title: "Blocked", dueDate: "2026-12-10" });
      refresh.mockRejectedValueOnce(
        new GoogleIntegrationError("REAUTHORIZATION_REQUIRED", 400)
      );
      expect(await automatic()).toBe("not_connected");
      expect(await integrationRow()).toMatchObject({
        status: "reauthorization_required",
        encryptedRefreshToken: null,
        lastSyncErrorCode: "REAUTHORIZATION_REQUIRED"
      });
      refresh.mockClear();
      expect(await automatic()).toBe("not_connected");
      expect(refresh).not.toHaveBeenCalled();
      expect(await prisma.calendarSyncChange.count()).toBe(1);
    });
  });

  describe("manual and automatic coexistence", () => {
    it("never overlaps a manual run, including credential refresh", async () => {
      const integration = await connectAndSettle();
      await createTask({ title: "Queued", dueDate: "2026-12-10" });
      refresh.mockClear();
      let release!: () => void;
      const held = withGoogleSyncLease(
        integration.id,
        () => new Promise<void>((resolve) => (release = resolve))
      );
      await vi.waitFor(async () =>
        expect((await integrationRow()).syncLeaseId).not.toBeNull()
      );
      expect(await automatic()).toBe("busy");
      await expect(manual()).rejects.toMatchObject({
        code: "SYNC_IN_PROGRESS"
      });
      await expect(disconnectGoogle(async () => true)).rejects.toMatchObject({
        code: "SYNC_IN_PROGRESS"
      });
      expect(refresh).not.toHaveBeenCalled();
      expect((await integrationRow()).autoSyncFailureCount).toBe(0);
      release();
      await held;
      expect(await automatic()).toBe("synced");
    });

    it("lets a manual run clear pending changes and reset backoff", async () => {
      await connectAndSettle();
      await createTask({ title: "Manual", dueDate: "2026-12-10" });
      google.failUpserts = 1;
      expect(await automatic()).toBe("failed");
      await manual();
      expect(await prisma.calendarSyncChange.count()).toBe(0);
      expect(await integrationRow()).toMatchObject({
        autoSyncFailureCount: 0,
        autoSyncRetryAt: null
      });
    });

    it("starts a reconnected integration with one full reconcile", async () => {
      await prisma.task.create({
        data: { title: "Existing", dueDate: new Date("2026-12-10") }
      });
      await prisma.calendarSyncChange.deleteMany();
      await connect();
      expect(await pending()).toMatchObject([
        { entityType: "full", entityId: "full" }
      ]);
      expect(await automatic()).toBe("synced");
      expect(google.events.size).toBe(1);
    });
  });

  describe("lost responses and stale retry state", () => {
    it("removes a managed event whose create response was lost, even after the task is deleted", async () => {
      await connectAndSettle();
      const task = await createTask({
        title: "Lost response",
        dueDate: "2026-12-10"
      });
      const upsert = google.upsertEvent.bind(google);
      google.upsertEvent = async (...args: Parameters<typeof upsert>) => {
        google.upsertEvent = upsert;
        await upsert(...args);
        throw new Error("response lost after Google stored the event");
      };
      expect(await automatic()).toBe("failed");
      expect(google.events.size).toBe(1);

      await deleteTask(task.id);
      await prisma.integration.updateMany({ data: { autoSyncRetryAt: null } });
      expect(await automatic()).toBe("synced");
      expect(google.events.size).toBe(0);
    });

    it("does not let a stale failed run overwrite a newer success's retry state", async () => {
      await connectAndSettle();
      await createTask({ title: "Stale failure", dueDate: "2026-12-10" });
      const outcome = await runAutomaticGoogleSync({
        refreshAccessToken: (async () => {
          // A newer run succeeds while this run still holds its pre-lease snapshot.
          await prisma.integration.updateMany({
            where: { provider: "google" },
            data: {
              lastSuccessfulSyncAt: new Date(Date.now() + 1000),
              autoSyncFailureCount: 0,
              autoSyncRetryAt: null
            }
          });
          throw new Error("temporary refresh failure");
        }) as never,
        calendarGateway: () => google
      });
      expect(outcome).toBe("failed");
      expect(await integrationRow()).toMatchObject({
        autoSyncFailureCount: 0,
        autoSyncRetryAt: null
      });
    });
  });

  describe("watermark settlement", () => {
    it("keeps a change that commits with a lower revision during a run", async () => {
      await connectAndSettle();
      await createTask({ title: "Projected", dueDate: "2026-12-10" });
      const late = await createTask({
        title: "Late commit",
        dueDate: "2026-12-11"
      });
      // Simulate a writer whose transaction took a lower revision before the
      // run's snapshot but committed after it.
      await prisma.calendarSyncChange.deleteMany({
        where: { entityType: "task", entityId: late.id }
      });
      const upsert = google.upsertEvent.bind(google);
      google.upsertEvent = async (...args: Parameters<typeof upsert>) => {
        google.upsertEvent = upsert;
        await prisma.calendarSyncChange.create({
          data: {
            entityType: "task",
            entityId: late.id,
            revision: BigInt(1),
            changedAt: new Date()
          }
        });
        return upsert(...args);
      };
      await manual();
      expect(
        await prisma.calendarSyncChange.findMany({
          where: { entityType: "task", entityId: late.id }
        })
      ).toMatchObject([{ revision: BigInt(1) }]);
    });
  });

  describe("automatic synchronization toggle", () => {
    it("is off by default, can be turned on and off, and keeps changes for later", async () => {
      expect((await connectWithDefaults()).autoSyncEnabled).toBe(false);
      await manual();
      expect(await prisma.calendarSyncChange.count()).toBe(0);
      await setGoogleAutomaticSync(true);
      await setGoogleAutomaticSync(false);
      const task = await createTask({ title: "Later", dueDate: "2026-12-10" });
      refresh.mockClear();
      expect(await automatic()).toBe("disabled");
      expect(refresh).not.toHaveBeenCalled();
      expect(await prisma.calendarSyncChange.count()).toBe(1);

      await prisma.integration.updateMany({
        data: {
          autoSyncFailureCount: 4,
          autoSyncRetryAt: new Date(Date.now() + 600_000)
        }
      });
      await setGoogleAutomaticSync(true);
      expect(await integrationRow()).toMatchObject({
        autoSyncEnabled: true,
        autoSyncFailureCount: 0,
        autoSyncRetryAt: null
      });
      expect(await automatic()).toBe("synced");
      expect(google.eventFor(task.id)?.summary).toBe("Task: Later");
    });

    it("keeps Sync Now available while automatic sync is off", async () => {
      await connectAndSettle();
      await setGoogleAutomaticSync(false);
      const task = await createTask({ title: "Manual", dueDate: "2026-12-10" });
      await manual();
      expect(google.eventFor(task.id)?.summary).toBe("Task: Manual");
      expect(await prisma.calendarSyncChange.count()).toBe(0);
    });
  });
});
