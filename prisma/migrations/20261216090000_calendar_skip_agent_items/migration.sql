-- Calendar ownership for remote agent items. Additive only: one boolean column
-- on Task and one on Assignment, defaulting to false so every existing row keeps
-- its current calendar behaviour. Rows created through the remote MCP write tools
-- are set to true by the application, and the Google sync then skips them.

-- AlterTable
ALTER TABLE "Task" ADD COLUMN "calendarProjectionSkipped" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Assignment" ADD COLUMN "calendarProjectionSkipped" BOOLEAN NOT NULL DEFAULT false;
