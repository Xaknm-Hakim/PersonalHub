import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { dateOnly, todayDateOnly, ValidationError } from "@/lib/domain/dates";
import {
  createTask,
  updateTask,
  completeTask,
  deleteTask
} from "@/features/tasks/service";
import {
  createAssignment,
  updateAssignment,
  completeAssignment,
  deleteAssignment
} from "@/features/assignments/service";
import {
  createProject,
  updateProject,
  deleteProject
} from "@/features/projects/service";
import { createNote, updateNote, deleteNote } from "@/features/notes/service";
import { createTag, updateTag, deleteTag } from "@/features/tags/service";

/**
 * Write access for remote agents (Phase 3). Every change goes through the same
 * service functions as the web app and the REST API, so validation, tag and
 * link checks and the Google Calendar sync triggers all apply unchanged. Each
 * change is journaled with before and after snapshots so the owner can undo it
 * from Settings.
 */
export const entities = [
  "task",
  "assignment",
  "project",
  "note",
  "tag"
] as const;
export type Entity = (typeof entities)[number];
export const isEntity = (value: unknown): value is Entity =>
  typeof value === "string" && (entities as readonly string[]).includes(value);

export type Snapshot = Record<string, unknown>;
export type Actor = { grantId: string; clientName: string };

const tagInclude = { tags: { select: { id: true } } } as const;
const json = (value: unknown): Snapshot =>
  JSON.parse(JSON.stringify(value)) as Snapshot;

/** Full record with timestamps as ISO strings and tag ids in tagIds. */
export async function loadSnapshot(
  entity: Entity,
  id: string
): Promise<Snapshot | null> {
  let row: (Record<string, unknown> & { tags?: { id: string }[] }) | null;
  switch (entity) {
    case "task":
      row = await prisma.task.findUnique({
        where: { id },
        include: tagInclude
      });
      break;
    case "assignment":
      row = await prisma.assignment.findUnique({
        where: { id },
        include: tagInclude
      });
      break;
    case "note":
      row = await prisma.note.findUnique({
        where: { id },
        include: tagInclude
      });
      break;
    case "project":
      row = await prisma.project.findUnique({ where: { id } });
      break;
    case "tag":
      row = await prisma.tag.findUnique({ where: { id } });
      break;
  }
  if (!row) return null;
  const { tags, ...rest } = row;
  const snapshot = json(rest);
  if (tags) snapshot.tagIds = tags.map((tag) => tag.id).sort();
  return snapshot;
}

const str = (value: unknown) => (typeof value === "string" ? value : null);
const day = (value: unknown) => {
  const text = str(value);
  return text ? text.slice(0, 10) : null;
};

/** The service input for a full replace, built from a stored snapshot. */
function inputFrom(entity: Entity, s: Snapshot): Snapshot {
  switch (entity) {
    case "assignment":
      return {
        courseCode: s.courseCode,
        courseName: s.courseName,
        title: s.title,
        description: s.description,
        type: s.type,
        status: s.status,
        priority: s.priority,
        startDate: day(s.startDate),
        deadline: day(s.deadline),
        tagIds: s.tagIds
      };
    case "project":
      return {
        title: s.title,
        description: s.description,
        status: s.status,
        type: s.type,
        priority: s.priority,
        startDate: day(s.startDate),
        targetDate: day(s.targetDate),
        completedAt: day(s.completedAt),
        repositoryUrl: s.repositoryUrl,
        localPath: s.localPath,
        liveUrl: s.liveUrl,
        techStack: s.techStack,
        objective: s.objective,
        currentProgress: s.currentProgress,
        nextAction: s.nextAction,
        lessonsLearned: s.lessonsLearned
      };
    case "note":
      return {
        title: s.title,
        body: s.body,
        linkedTaskId: s.linkedTaskId,
        linkedAssignmentId: s.linkedAssignmentId,
        projectId: s.projectId,
        tagIds: s.tagIds
      };
    case "tag":
      return { name: s.name, color: s.color };
    case "task":
      return {};
  }
}

async function journal(
  actor: Actor,
  tool: string,
  entity: Entity,
  entityId: string,
  operation: "create" | "update" | "delete",
  before: Snapshot | null,
  after: Snapshot | null
) {
  await prisma.agentWrite.create({
    data: {
      grantId: actor.grantId,
      clientName: actor.clientName.slice(0, 80),
      tool,
      entity,
      entityId,
      operation,
      before: (before ?? undefined) as Prisma.InputJsonValue | undefined,
      after: (after ?? undefined) as Prisma.InputJsonValue | undefined
    }
  });
}

export class NotFound extends Error {}

export async function createEntity(
  actor: Actor,
  entity: Entity,
  fields: unknown
) {
  let row: { id: string };
  switch (entity) {
    case "task":
      row = await createTask(fields);
      break;
    case "assignment":
      row = await createAssignment(fields);
      break;
    case "project":
      row = await createProject(fields);
      break;
    case "note":
      row = await createNote(fields);
      break;
    case "tag":
      row = await createTag(fields);
      break;
  }
  // Calendar ownership: the agent writes its own calendar event, so PersonalHub's
  // Google sync must not project items it creates. Items the owner creates in the
  // app keep the default and sync as before.
  if (entity === "task" || entity === "assignment") {
    if (entity === "task")
      await prisma.task.update({
        where: { id: row.id },
        data: { calendarProjectionSkipped: true }
      });
    else
      await prisma.assignment.update({
        where: { id: row.id },
        data: { calendarProjectionSkipped: true }
      });
    // The flag is not in the sync trigger's column list, so record the change
    // explicitly. Without it, a sync run between the insert and this update
    // could project the item and never remove it.
    await prisma.$executeRaw`
      INSERT INTO "CalendarSyncChange" ("entityType", "entityId", "revision", "changedAt")
      VALUES (${entity}, ${row.id}, nextval(pg_get_serial_sequence('"CalendarSyncChange"', 'revision')), CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
      ON CONFLICT ("entityType", "entityId") DO UPDATE
      SET "revision" = EXCLUDED."revision", "changedAt" = EXCLUDED."changedAt"`;
  }
  const after = await loadSnapshot(entity, row.id);
  await journal(actor, "create", entity, row.id, "create", null, after);
  return after;
}

export async function updateEntity(
  actor: Actor,
  entity: Entity,
  id: string,
  fields: unknown
) {
  const before = await loadSnapshot(entity, id);
  if (!before) throw new NotFound();
  if (!fields || typeof fields !== "object" || Array.isArray(fields))
    throw new ValidationError({ fields: "Provide an object of fields." });
  const patch = fields as Snapshot;
  const merged = { ...inputFrom(entity, before), ...patch };
  if (entity === "project") {
    const closing = merged.status === "completed";
    if (closing && !merged.completedAt)
      merged.completedAt = dateOnly(todayDateOnly());
    if (!closing && !("completedAt" in patch)) merged.completedAt = null;
  }
  let row: unknown;
  switch (entity) {
    case "task":
      row = await updateTask(id, patch);
      break;
    case "assignment":
      row = await updateAssignment(id, merged);
      break;
    case "project":
      row = await updateProject(id, merged);
      break;
    case "note":
      row = await updateNote(id, merged);
      break;
    case "tag":
      row = await updateTag(id, merged);
      break;
  }
  if (!row) throw new NotFound();
  const after = await loadSnapshot(entity, id);
  await journal(actor, "update", entity, id, "update", before, after);
  return after;
}

/** Completes a task, assignment or project. Other entities have no completed state. */
export async function completeEntity(actor: Actor, entity: Entity, id: string) {
  if (entity === "task" || entity === "assignment") {
    const before = await loadSnapshot(entity, id);
    if (!before) throw new NotFound();
    const row =
      entity === "task" ? await completeTask(id) : await completeAssignment(id);
    if (!row) throw new NotFound();
    const after = await loadSnapshot(entity, id);
    if (JSON.stringify(before) !== JSON.stringify(after))
      await journal(actor, "complete", entity, id, "update", before, after);
    return after;
  }
  if (entity === "project")
    return updateEntity(actor, entity, id, { status: "completed" });
  throw new ValidationError({ entity: "This entity cannot be completed." });
}

export async function deleteEntity(actor: Actor, entity: Entity, id: string) {
  const before = await loadSnapshot(entity, id);
  if (!before) throw new NotFound();
  let row: unknown;
  switch (entity) {
    case "task":
      row = await deleteTask(id);
      break;
    case "assignment":
      row = await deleteAssignment(id);
      break;
    case "project":
      row = await deleteProject(id);
      break;
    case "note":
      row = await deleteNote(id);
      break;
    case "tag":
      row = await deleteTag(id);
      break;
  }
  if (!row) throw new NotFound();
  await journal(actor, "delete", entity, id, "delete", before, null);
  return before;
}

/* ------------------------------ undo ------------------------------ */

const restorable: Record<
  Entity,
  { fields: string[]; dates: string[]; links: Record<string, Entity> }
> = {
  task: {
    fields: [
      "title",
      "description",
      "status",
      "priority",
      "startDate",
      "dueDate",
      "completedAt",
      "projectId"
    ],
    dates: ["startDate", "dueDate", "completedAt"],
    links: { projectId: "project" }
  },
  assignment: {
    fields: [
      "courseCode",
      "courseName",
      "title",
      "description",
      "type",
      "status",
      "priority",
      "startDate",
      "deadline",
      "completedAt"
    ],
    dates: ["startDate", "deadline", "completedAt"],
    links: {}
  },
  project: {
    fields: [
      "title",
      "description",
      "status",
      "type",
      "priority",
      "startDate",
      "targetDate",
      "completedAt",
      "repositoryUrl",
      "localPath",
      "liveUrl",
      "techStack",
      "objective",
      "currentProgress",
      "nextAction",
      "lessonsLearned"
    ],
    dates: ["startDate", "targetDate", "completedAt"],
    links: {}
  },
  note: {
    fields: [
      "title",
      "body",
      "linkedTaskId",
      "linkedAssignmentId",
      "projectId"
    ],
    dates: [],
    links: {
      linkedTaskId: "task",
      linkedAssignmentId: "assignment",
      projectId: "project"
    }
  },
  tag: { fields: ["name", "color"], dates: [], links: {} }
};

async function exists(entity: Entity, id: string) {
  const where = { where: { id } };
  switch (entity) {
    case "task":
      return (await prisma.task.count(where)) > 0;
    case "assignment":
      return (await prisma.assignment.count(where)) > 0;
    case "project":
      return (await prisma.project.count(where)) > 0;
    case "note":
      return (await prisma.note.count(where)) > 0;
    case "tag":
      return (await prisma.tag.count(where)) > 0;
  }
}

async function restoreData(entity: Entity, snapshot: Snapshot) {
  const spec = restorable[entity];
  const data: Record<string, unknown> = {};
  for (const field of spec.fields) {
    let value = snapshot[field] ?? null;
    if (spec.dates.includes(field) && typeof value === "string")
      value = new Date(value);
    const target = spec.links[field];
    if (target && typeof value === "string" && !(await exists(target, value)))
      value = null; // The linked item is gone, so leave the link empty.
    data[field] = value;
  }
  // Restore the original timestamps too, so undoing a chain of changes in
  // reverse order still sees each item exactly as that change left it.
  for (const field of ["createdAt", "updatedAt"])
    if (typeof snapshot[field] === "string")
      data[field] = new Date(snapshot[field] as string);
  const ids = Array.isArray(snapshot.tagIds)
    ? (snapshot.tagIds as string[])
    : undefined;
  let tagRefs: { id: string }[] | undefined;
  if (ids) {
    const present = await prisma.tag.findMany({
      where: { id: { in: ids } },
      select: { id: true }
    });
    tagRefs = present;
  }
  return { data, tagRefs };
}

export class UndoRefused extends Error {}

/** Undoes one journaled change. Refuses, with a reason, when the item changed since. */
export async function undoAgentWrite(writeId: string) {
  const entry = await prisma.agentWrite.findUnique({ where: { id: writeId } });
  if (!entry) throw new UndoRefused("That change no longer exists.");
  if (entry.undoneAt) throw new UndoRefused("Already undone.");
  if (!isEntity(entry.entity)) throw new UndoRefused("Unknown item type.");
  const entity = entry.entity;
  const before = (entry.before ?? null) as Snapshot | null;
  const after = (entry.after ?? null) as Snapshot | null;
  const current = await loadSnapshot(entity, entry.entityId);
  const changedSince =
    current && after && current.updatedAt !== after.updatedAt;

  if (entry.operation === "create") {
    if (current) {
      if (changedSince)
        throw new UndoRefused(
          "The item was edited afterwards, so it was kept."
        );
      await removeRow(entity, entry.entityId);
    }
  } else if (entry.operation === "update") {
    if (!current || !before)
      throw new UndoRefused("The item no longer exists.");
    if (changedSince)
      throw new UndoRefused("The item was edited afterwards, so it was kept.");
    const { data, tagRefs } = await restoreData(entity, before);
    await updateRow(entity, entry.entityId, data, tagRefs);
  } else {
    if (current) throw new UndoRefused("An item with this id exists again.");
    if (!before) throw new UndoRefused("Nothing stored to restore.");
    const { data, tagRefs } = await restoreData(entity, before);
    await createRow(entity, entry.entityId, data, tagRefs);
  }
  await prisma.agentWrite.update({
    where: { id: writeId },
    data: { undoneAt: new Date() }
  });
}

type Tags = { id: string }[] | undefined;
const set = (tags: Tags) => (tags ? { tags: { set: tags } } : {});
const connect = (tags: Tags) => (tags ? { tags: { connect: tags } } : {});

async function removeRow(entity: Entity, id: string) {
  switch (entity) {
    case "task":
      await prisma.task.delete({ where: { id } });
      break;
    case "assignment":
      await prisma.assignment.delete({ where: { id } });
      break;
    case "project":
      await prisma.project.delete({ where: { id } });
      break;
    case "note":
      await prisma.note.delete({ where: { id } });
      break;
    case "tag":
      await prisma.tag.delete({ where: { id } });
      break;
  }
}

async function updateRow(
  entity: Entity,
  id: string,
  data: Record<string, unknown>,
  tags: Tags
) {
  const where = { id };
  switch (entity) {
    case "task":
      await prisma.task.update({
        where,
        data: { ...data, ...set(tags) } as Prisma.TaskUncheckedUpdateInput
      });
      break;
    case "assignment":
      await prisma.assignment.update({
        where,
        data: { ...data, ...set(tags) } as Prisma.AssignmentUncheckedUpdateInput
      });
      break;
    case "project":
      await prisma.project.update({
        where,
        data: data as Prisma.ProjectUncheckedUpdateInput
      });
      break;
    case "note":
      await prisma.note.update({
        where,
        data: { ...data, ...set(tags) } as Prisma.NoteUncheckedUpdateInput
      });
      break;
    case "tag":
      await prisma.tag.update({
        where,
        data: data as Prisma.TagUncheckedUpdateInput
      });
      break;
  }
}

async function createRow(
  entity: Entity,
  id: string,
  data: Record<string, unknown>,
  tags: Tags
) {
  switch (entity) {
    case "task":
      await prisma.task.create({
        data: {
          id,
          ...data,
          ...connect(tags)
        } as Prisma.TaskUncheckedCreateInput
      });
      break;
    case "assignment":
      await prisma.assignment.create({
        data: {
          id,
          ...data,
          ...connect(tags)
        } as Prisma.AssignmentUncheckedCreateInput
      });
      break;
    case "project":
      await prisma.project.create({
        data: { id, ...data } as Prisma.ProjectUncheckedCreateInput
      });
      break;
    case "note":
      await prisma.note.create({
        data: {
          id,
          ...data,
          ...connect(tags)
        } as Prisma.NoteUncheckedCreateInput
      });
      break;
    case "tag":
      await prisma.tag.create({
        data: { id, ...data } as Prisma.TagUncheckedCreateInput
      });
      break;
  }
}
