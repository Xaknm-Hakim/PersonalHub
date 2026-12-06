-- v3.3 automatic Google Calendar synchronization. Additive only: new nullable
-- or defaulted Integration columns, one new table, and triggers that write to
-- that table. No existing column, row, or constraint is changed or removed.

-- AlterTable
ALTER TABLE "Integration" ADD COLUMN     "autoSyncEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "autoSyncFailureCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "autoSyncRetryAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "CalendarSyncChange" (
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "revision" BIGSERIAL NOT NULL,
    "changedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CalendarSyncChange_pkey" PRIMARY KEY ("entityType","entityId")
);

-- Records that a task or assignment's calendar projection may be stale. It runs
-- inside the transaction of the source INSERT, UPDATE, or DELETE, so the change
-- record commits or rolls back with the mutation itself, whichever code path
-- (browser, API, script) made it. A repeated change to the same item takes a
-- new revision; a sync run deletes the row only if the revision it read is
-- still current. Timestamps are stored as UTC like every Prisma DateTime.
CREATE FUNCTION "personalhub_record_calendar_sync_change"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    changed_id TEXT;
BEGIN
    IF TG_OP = 'DELETE' THEN
        changed_id := OLD."id";
    ELSE
        changed_id := NEW."id";
    END IF;
    INSERT INTO "CalendarSyncChange" ("entityType", "entityId", "revision", "changedAt")
    VALUES (
        TG_ARGV[0],
        changed_id,
        nextval(pg_get_serial_sequence('"CalendarSyncChange"', 'revision')),
        CURRENT_TIMESTAMP AT TIME ZONE 'UTC'
    )
    ON CONFLICT ("entityType", "entityId") DO UPDATE
    SET "revision" = EXCLUDED."revision", "changedAt" = EXCLUDED."changedAt";
    RETURN NULL;
END;
$$;

-- Only fields that affect the projection (eligibility, title, date) mark an
-- update as relevant. Description, priority, project, and tag edits do not.
CREATE TRIGGER "Task_calendar_sync_insert_delete"
AFTER INSERT OR DELETE ON "Task"
FOR EACH ROW EXECUTE FUNCTION "personalhub_record_calendar_sync_change"('task');

CREATE TRIGGER "Task_calendar_sync_update"
AFTER UPDATE OF "title", "dueDate", "status" ON "Task"
FOR EACH ROW
WHEN (
    OLD."title" IS DISTINCT FROM NEW."title"
    OR OLD."dueDate" IS DISTINCT FROM NEW."dueDate"
    OR OLD."status" IS DISTINCT FROM NEW."status"
)
EXECUTE FUNCTION "personalhub_record_calendar_sync_change"('task');

CREATE TRIGGER "Assignment_calendar_sync_insert_delete"
AFTER INSERT OR DELETE ON "Assignment"
FOR EACH ROW EXECUTE FUNCTION "personalhub_record_calendar_sync_change"('assignment');

CREATE TRIGGER "Assignment_calendar_sync_update"
AFTER UPDATE OF "title", "deadline", "status" ON "Assignment"
FOR EACH ROW
WHEN (
    OLD."title" IS DISTINCT FROM NEW."title"
    OR OLD."deadline" IS DISTINCT FROM NEW."deadline"
    OR OLD."status" IS DISTINCT FROM NEW."status"
)
EXECUTE FUNCTION "personalhub_record_calendar_sync_change"('assignment');

-- Changes made before this migration were never recorded, so the first
-- automatic run after deployment performs one full reconcile.
INSERT INTO "CalendarSyncChange" ("entityType", "entityId", "changedAt")
VALUES ('full', 'full', CURRENT_TIMESTAMP AT TIME ZONE 'UTC');
