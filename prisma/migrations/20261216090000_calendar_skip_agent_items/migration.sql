-- Calendar ownership for remote agent items. Adds one boolean column to Task and
-- one to Assignment, defaulting to false. Rows created through the remote MCP write
-- tools are set to true by the application and by the backfill at the end of this
-- file, and the Google sync then skips them. Only backfilled items that already had
-- a calendar projection get a change record, so the sync removes that copy.

-- AlterTable
ALTER TABLE "Task" ADD COLUMN "calendarProjectionSkipped" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Assignment" ADD COLUMN "calendarProjectionSkipped" BOOLEAN NOT NULL DEFAULT false;

-- Backfill: items created through the remote MCP write tools before this change
-- are marked, so the sync stops projecting them. Only items the journal records
-- as created by an agent are marked; app-created items are not touched.
UPDATE "Task" SET "calendarProjectionSkipped" = true
WHERE "id" IN (SELECT "entityId" FROM "AgentWrite" WHERE "entity" = 'task' AND "operation" = 'create');

UPDATE "Assignment" SET "calendarProjectionSkipped" = true
WHERE "id" IN (SELECT "entityId" FROM "AgentWrite" WHERE "entity" = 'assignment' AND "operation" = 'create');

-- Flag-only updates do not fire the sync triggers, so record a change for each
-- backfilled item that already has a Google projection. The next sync run removes
-- PersonalHub's copy and leaves the event that the agent created in Calendar.
INSERT INTO "CalendarSyncChange" ("entityType", "entityId", "revision", "changedAt")
SELECT 'task', t."id", nextval(pg_get_serial_sequence('"CalendarSyncChange"', 'revision')), CURRENT_TIMESTAMP AT TIME ZONE 'UTC'
FROM "Task" t
WHERE t."calendarProjectionSkipped"
  AND EXISTS (SELECT 1 FROM "ExternalResource" e WHERE e."localEntityType" = 'task' AND e."localEntityId" = t."id")
ON CONFLICT ("entityType", "entityId") DO UPDATE
SET "revision" = EXCLUDED."revision", "changedAt" = EXCLUDED."changedAt";

INSERT INTO "CalendarSyncChange" ("entityType", "entityId", "revision", "changedAt")
SELECT 'assignment', a."id", nextval(pg_get_serial_sequence('"CalendarSyncChange"', 'revision')), CURRENT_TIMESTAMP AT TIME ZONE 'UTC'
FROM "Assignment" a
WHERE a."calendarProjectionSkipped"
  AND EXISTS (SELECT 1 FROM "ExternalResource" e WHERE e."localEntityType" = 'assignment' AND e."localEntityId" = a."id")
ON CONFLICT ("entityType", "entityId") DO UPDATE
SET "revision" = EXCLUDED."revision", "changedAt" = EXCLUDED."changedAt";
