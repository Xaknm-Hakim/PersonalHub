import { createHash, randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { dateOnly, addDays } from "@/lib/domain/dates";
import { isAssignmentClosed, isTaskClosed } from "@/lib/domain/status";
import { logEvent } from "@/lib/logging";
import { GOOGLE_CALENDAR_NAME, GOOGLE_PROVIDER } from "./constants";
import { GoogleIntegrationError } from "./client";

export type GoogleEventProjection = {
  summary: string;
  startDate: string;
  endDate: string;
  localEntityType: "task" | "assignment" | "other";
  localEntityId: string;
};

export interface GoogleCalendarGateway {
  createCalendar(summary: string, managementMarker: string): Promise<string>;
  findManagedCalendars(managementMarker: string): Promise<string[]>;
  calendarExists(calendarId: string): Promise<boolean>;
  upsertEvent(
    calendarId: string,
    eventId: string,
    projection: GoogleEventProjection
  ): Promise<string>;
  deleteEvent(calendarId: string, eventId: string): Promise<void>;
}

type EligibleItem = {
  type: "task" | "assignment";
  id: string;
  title: string;
  date: Date;
};

export class GoogleSyncError extends Error {
  constructor(
    public code: string,
    public result?: GoogleSyncResult
  ) {
    super("Google Calendar synchronization did not complete.");
    this.name = "GoogleSyncError";
  }
}

export type GoogleSyncResult = {
  eligible: number;
  created: number;
  updated: number;
  deleted: number;
  failed: number;
};

function eventId(type: string, id: string) {
  return `ph${createHash("sha256").update(`${type}:${id}`).digest("hex")}`;
}

function projection(item: EligibleItem): GoogleEventProjection {
  const startDate = dateOnly(item.date)!;
  return {
    summary: `${item.type === "task" ? "Task" : "Assignment"}: ${item.title}`,
    startDate,
    endDate: dateOnly(addDays(item.date, 1))!,
    localEntityType: item.type,
    localEntityId: item.id
  };
}

function safeCode(error: unknown) {
  return error instanceof GoogleIntegrationError
    ? error.code
    : "SYNC_ITEM_FAILED";
}

type ProjectionSource = {
  id: string;
  title: string;
  status: string;
  calendarProjectionSkipped: boolean;
};

function eligibleTask(
  task: ProjectionSource & { dueDate: Date | null }
): EligibleItem | null {
  return task.dueDate &&
    !task.calendarProjectionSkipped &&
    !isTaskClosed(task.status)
    ? { type: "task", id: task.id, title: task.title, date: task.dueDate }
    : null;
}

function eligibleAssignment(
  assignment: ProjectionSource & { deadline: Date }
): EligibleItem | null {
  return !assignment.calendarProjectionSkipped &&
    !isAssignmentClosed(assignment.status)
    ? {
        type: "assignment",
        id: assignment.id,
        title: assignment.title,
        date: assignment.deadline
      }
    : null;
}

async function eligibleItems(): Promise<EligibleItem[]> {
  const [tasks, assignments] = await Promise.all([
    prisma.task.findMany({ where: { dueDate: { not: null } } }),
    prisma.assignment.findMany()
  ]);
  return [
    ...tasks.flatMap((task) => eligibleTask(task) ?? []),
    ...assignments.flatMap((assignment) => eligibleAssignment(assignment) ?? [])
  ];
}

type SyncOperation = "manual_sync" | "automatic_sync";

type Mapping = {
  id: string;
  localEntityType: string;
  localEntityId: string;
  externalResourceId: string;
};

type ProjectionRun = {
  integrationId: string;
  calendarId: string;
  google: GoogleCalendarGateway;
  renewLease: () => Promise<void>;
  result: GoogleSyncResult;
  firstErrorCode?: string;
};

async function ensureManagedCalendar(
  integration: { id: string; externalCalendarId: string | null },
  google: GoogleCalendarGateway,
  renewLease: () => Promise<void>
) {
  let calendarId = integration.externalCalendarId;
  const managementMarker = `personalhub-integration:${integration.id}`;
  try {
    await renewLease();
    if (calendarId && (await google.calendarExists(calendarId)))
      return { calendarId, replaced: false };
    const managedCalendars =
      await google.findManagedCalendars(managementMarker);
    if (managedCalendars.length > 1)
      throw new GoogleIntegrationError("MULTIPLE_MANAGED_CALENDARS");
    calendarId =
      managedCalendars[0] ??
      (await google.createCalendar(GOOGLE_CALENDAR_NAME, managementMarker));
    await prisma.integration.update({
      where: { id: integration.id },
      data: { externalCalendarId: calendarId }
    });
    return {
      calendarId,
      replaced: calendarId !== integration.externalCalendarId
    };
  } catch (error) {
    const code = safeCode(error);
    await prisma.integration.update({
      where: { id: integration.id },
      data: { lastSyncErrorCode: code }
    });
    throw new GoogleSyncError(code);
  }
}

async function projectItem(
  run: ProjectionRun,
  item: EligibleItem,
  mapping: Mapping | undefined
) {
  const deterministicEventId =
    mapping?.externalResourceId ?? eventId(item.type, item.id);
  try {
    await run.renewLease();
    // Record the managed event id before the provider call. If Google stores
    // the event but its response is lost, the mapping still lets a later run
    // delete that event, even after the local item has been deleted or closed.
    // The id is deterministic, so upsertEvent always returns this same id.
    await prisma.externalResource.upsert({
      where: {
        provider_localEntityType_localEntityId: {
          provider: GOOGLE_PROVIDER,
          localEntityType: item.type,
          localEntityId: item.id
        }
      },
      create: {
        integrationId: run.integrationId,
        provider: GOOGLE_PROVIDER,
        localEntityType: item.type,
        localEntityId: item.id,
        externalResourceId: deterministicEventId
      },
      update: { externalResourceId: deterministicEventId }
    });
    await run.google.upsertEvent(
      run.calendarId,
      deterministicEventId,
      projection(item)
    );
    if (mapping) run.result.updated += 1;
    else run.result.created += 1;
    return true;
  } catch (error) {
    rethrowLeaseLoss(error);
    run.result.failed += 1;
    run.firstErrorCode ??= safeCode(error);
    return false;
  }
}

async function removeProjection(run: ProjectionRun, mapping: Mapping) {
  try {
    await run.renewLease();
    await run.google.deleteEvent(run.calendarId, mapping.externalResourceId);
    await prisma.externalResource.delete({ where: { id: mapping.id } });
    run.result.deleted += 1;
    return true;
  } catch (error) {
    rethrowLeaseLoss(error);
    run.result.failed += 1;
    run.firstErrorCode ??= safeCode(error);
    return false;
  }
}

/** A run that lost its lease must stop at once, not count the loss as an item failure. */
function rethrowLeaseLoss(error: unknown) {
  if (error instanceof GoogleSyncError && error.code === "SYNC_LEASE_LOST")
    throw error;
}

async function finishRun(
  run: ProjectionRun,
  operation: SyncOperation,
  startedAt: number
) {
  // Final check before any status write: a run that lost its lease while
  // stalled must not overwrite the status of the run that now holds it.
  await run.renewLease();
  const { result, firstErrorCode } = run;
  if (result.failed) {
    await prisma.integration.update({
      where: { id: run.integrationId },
      data: { lastSyncErrorCode: firstErrorCode ?? "PARTIAL_FAILURE" }
    });
    logEvent("warn", "google_calendar_sync_failed", {
      provider: GOOGLE_PROVIDER,
      integrationId: run.integrationId,
      operation,
      eligible: result.eligible,
      created: result.created,
      updated: result.updated,
      deleted: result.deleted,
      failed: result.failed,
      errorCode: firstErrorCode,
      durationMs: Date.now() - startedAt
    });
    throw new GoogleSyncError("PARTIAL_FAILURE", result);
  }

  await prisma.integration.update({
    where: { id: run.integrationId },
    data: {
      lastSuccessfulSyncAt: new Date(),
      lastSyncErrorCode: null,
      autoSyncFailureCount: 0,
      autoSyncRetryAt: null
    }
  });
  logEvent("info", "google_calendar_sync_succeeded", {
    provider: GOOGLE_PROVIDER,
    integrationId: run.integrationId,
    operation,
    ...result,
    durationMs: Date.now() - startedAt
  });
  return result;
}

async function connectedIntegration(integrationId: string) {
  const integration = await prisma.integration.findUnique({
    where: { id: integrationId },
    include: { externalResources: true }
  });
  if (
    !integration ||
    integration.status !== "connected" ||
    !integration.encryptedRefreshToken
  )
    throw new GoogleSyncError("NOT_CONNECTED");
  return integration;
}

export async function reconcileGoogleCalendar(
  integrationId: string,
  google: GoogleCalendarGateway,
  renewLease: () => Promise<void>,
  operation: SyncOperation = "manual_sync"
): Promise<GoogleSyncResult> {
  const startedAt = Date.now();
  const integration = await connectedIntegration(integrationId);
  // Snapshot the pending rows before any source item is read. Revisions are
  // allocated inside writers' transactions, so a lower revision can commit
  // after a higher one; settling by range could delete a change that was never
  // projected. Each row is settled by its exact revision below instead.
  const pendingAtStart = await prisma.calendarSyncChange.findMany({
    select: { entityType: true, entityId: true, revision: true }
  });
  const { calendarId } = await ensureManagedCalendar(
    integration,
    google,
    renewLease
  );

  const items = await eligibleItems();
  const eligibleKeys = new Set(items.map((item) => `${item.type}:${item.id}`));
  const mappings = new Map(
    integration.externalResources.map((mapping) => [
      `${mapping.localEntityType}:${mapping.localEntityId}`,
      mapping
    ])
  );
  const run: ProjectionRun = {
    integrationId: integration.id,
    calendarId,
    google,
    renewLease,
    result: {
      eligible: items.length,
      created: 0,
      updated: 0,
      deleted: 0,
      failed: 0
    }
  };

  for (const item of items)
    await projectItem(run, item, mappings.get(`${item.type}:${item.id}`));

  for (const mapping of integration.externalResources) {
    const key = `${mapping.localEntityType}:${mapping.localEntityId}`;
    if (!eligibleKeys.has(key)) await removeProjection(run, mapping);
  }

  if (!run.result.failed) {
    await renewLease();
    for (const change of pendingAtStart) await settleChange(change);
  }
  return finishRun(run, operation, startedAt);
}

export const FULL_SYNC_CHANGE = {
  entityType: "full",
  entityId: "full"
} as const;

/** Most changes one automatic run handles; the rest wait for the next run. */
export const PENDING_CHANGE_BATCH = 100;

type PendingChange = { entityType: string; entityId: string; revision: bigint };

function pendingChanges() {
  return prisma.calendarSyncChange.findMany({
    select: { entityType: true, entityId: true, revision: true },
    orderBy: { revision: "asc" },
    take: PENDING_CHANGE_BATCH
  });
}

/** Deletes a change only if nothing changed the item again since it was read. */
function settleChange(change: PendingChange) {
  return prisma.calendarSyncChange.deleteMany({
    where: {
      entityType: change.entityType,
      entityId: change.entityId,
      revision: change.revision
    }
  });
}

/** The item's current projection target (if eligible) and its managed event (if any). */
async function changeTarget(change: PendingChange) {
  const select = {
    id: true,
    title: true,
    status: true,
    calendarProjectionSkipped: true
  } as const;
  const item =
    change.entityType === "task"
      ? await prisma.task
          .findUnique({
            where: { id: change.entityId },
            select: { ...select, dueDate: true }
          })
          .then((task) => (task ? eligibleTask(task) : null))
      : change.entityType === "assignment"
        ? await prisma.assignment
            .findUnique({
              where: { id: change.entityId },
              select: { ...select, deadline: true }
            })
            .then((assignment) =>
              assignment ? eligibleAssignment(assignment) : null
            )
        : null;
  const mapping = await prisma.externalResource.findUnique({
    where: {
      provider_localEntityType_localEntityId: {
        provider: GOOGLE_PROVIDER,
        localEntityType: change.entityType,
        localEntityId: change.entityId
      }
    }
  });
  return { item, mapping: mapping ?? undefined };
}

/**
 * Settles, without contacting Google, every pending change that cannot affect
 * the calendar: an undated or closed item that has no managed event. Returns
 * how many pending changes remain and need a provider run.
 */
export async function settleChangesWithoutProviderWork() {
  for (const change of await pendingChanges()) {
    if (change.entityType === FULL_SYNC_CHANGE.entityType) continue;
    const { item, mapping } = await changeTarget(change);
    if (!item && !mapping) await settleChange(change);
  }
  return prisma.calendarSyncChange.count();
}

/**
 * Projects only the items recorded as changed. A pending full-sync request, or
 * a dedicated calendar that had to be rediscovered or recreated, falls back to
 * the full reconcile so every mapping is checked against the current calendar.
 */
export async function reconcilePendingGoogleCalendarChanges(
  integrationId: string,
  google: GoogleCalendarGateway,
  renewLease: () => Promise<void>
): Promise<GoogleSyncResult> {
  const startedAt = Date.now();
  const integration = await connectedIntegration(integrationId);
  const changes = await pendingChanges();
  if (
    changes.some((change) => change.entityType === FULL_SYNC_CHANGE.entityType)
  )
    return reconcileGoogleCalendar(
      integrationId,
      google,
      renewLease,
      "automatic_sync"
    );
  const { calendarId, replaced } = await ensureManagedCalendar(
    integration,
    google,
    renewLease
  );
  if (replaced)
    return reconcileGoogleCalendar(
      integrationId,
      google,
      renewLease,
      "automatic_sync"
    );

  const run: ProjectionRun = {
    integrationId: integration.id,
    calendarId,
    google,
    renewLease,
    result: { eligible: 0, created: 0, updated: 0, deleted: 0, failed: 0 }
  };
  for (const change of changes) {
    const { item, mapping } = await changeTarget(change);
    if (item) run.result.eligible += 1;
    const settled = item
      ? await projectItem(run, item, mapping)
      : mapping
        ? await removeProjection(run, mapping)
        : true;
    if (settled) await settleChange(change);
  }
  return finishRun(run, "automatic_sync", startedAt);
}

/** Durably asks the next automatic run for a full reconcile. */
export async function requestFullGoogleCalendarSync() {
  await prisma.$executeRaw`
    INSERT INTO "CalendarSyncChange" ("entityType", "entityId", "revision", "changedAt")
    VALUES (
      ${FULL_SYNC_CHANGE.entityType},
      ${FULL_SYNC_CHANGE.entityId},
      nextval(pg_get_serial_sequence('"CalendarSyncChange"', 'revision')),
      CURRENT_TIMESTAMP AT TIME ZONE 'UTC'
    )
    ON CONFLICT ("entityType", "entityId") DO UPDATE
    SET "revision" = EXCLUDED."revision", "changedAt" = EXCLUDED."changedAt"`;
}

async function leasedIntegrationId() {
  const integration = await prisma.integration.findUnique({
    where: { provider: GOOGLE_PROVIDER },
    select: { id: true, status: true, encryptedRefreshToken: true }
  });
  if (
    !integration ||
    integration.status !== "connected" ||
    !integration.encryptedRefreshToken
  )
    throw new GoogleSyncError("NOT_CONNECTED");
  return integration.id;
}

export async function syncGoogleCalendar(
  google: GoogleCalendarGateway
): Promise<GoogleSyncResult> {
  const integrationId = await leasedIntegrationId();
  return withGoogleSyncLease(integrationId, (renewLease) =>
    reconcileGoogleCalendar(integrationId, google, renewLease)
  );
}

export async function syncPendingGoogleCalendarChanges(
  google: GoogleCalendarGateway
): Promise<GoogleSyncResult> {
  const integrationId = await leasedIntegrationId();
  return withGoogleSyncLease(integrationId, (renewLease) =>
    reconcilePendingGoogleCalendarChanges(integrationId, google, renewLease)
  );
}

export async function withGoogleSyncLease<T>(
  integrationId: string,
  operation: (renewLease: () => Promise<void>) => Promise<T>
) {
  const leaseId = randomUUID();
  const now = new Date();
  const lease = await prisma.integration.updateMany({
    where: {
      id: integrationId,
      OR: [
        { syncLeaseId: null },
        { syncLeaseExpiresAt: null },
        { syncLeaseExpiresAt: { lt: now } }
      ]
    },
    data: {
      syncLeaseId: leaseId,
      syncLeaseExpiresAt: new Date(now.getTime() + 10 * 60 * 1000)
    }
  });
  if (lease.count !== 1) throw new GoogleSyncError("SYNC_IN_PROGRESS");
  const renewLease = async () => {
    const renewed = await prisma.integration.updateMany({
      where: { id: integrationId, syncLeaseId: leaseId },
      data: { syncLeaseExpiresAt: new Date(Date.now() + 10 * 60 * 1000) }
    });
    if (renewed.count !== 1) throw new GoogleSyncError("SYNC_LEASE_LOST");
  };
  try {
    return await operation(renewLease);
  } finally {
    await prisma.integration.updateMany({
      where: { id: integrationId, syncLeaseId: leaseId },
      data: { syncLeaseId: null, syncLeaseExpiresAt: null }
    });
  }
}
