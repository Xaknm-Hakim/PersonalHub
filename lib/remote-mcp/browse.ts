import { prisma } from "@/lib/prisma";
import { loadSnapshot, type Entity } from "@/lib/remote-mcp/write";

/**
 * Search and get for write-approved connectors. Unlike the Today and Upcoming
 * tools these return ids and the full text, because an agent cannot change an
 * item it cannot name. Search shortens long text; get returns everything.
 */
const searchTextLimit = 500;
export const maximumSearchResults = 50;

function shorten(snapshot: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(snapshot))
    out[key] =
      typeof value === "string" && value.length > searchTextLimit
        ? `${value.slice(0, searchTextLimit)}… (shortened; use get for the full text)`
        : value;
  return out;
}

export async function getEntity(entity: Entity, id: string) {
  return loadSnapshot(entity, id);
}

export async function searchEntities(
  entity: Entity,
  options: { q?: string; limit?: number }
) {
  const take = Math.min(
    Math.max(Math.trunc(options.limit ?? 25) || 25, 1),
    maximumSearchResults
  );
  const q = options.q?.trim().slice(0, 200) || undefined;
  const like = (...fields: string[]) =>
    q
      ? {
          OR: fields.map((field) => ({
            [field]: { contains: q, mode: "insensitive" as const }
          }))
        }
      : {};
  let ids: { id: string }[];
  const select = { id: true } as const;
  const orderBy = { updatedAt: "desc" as const };
  switch (entity) {
    case "task":
      ids = await prisma.task.findMany({
        where: like("title", "description"),
        select,
        orderBy,
        take
      });
      break;
    case "assignment":
      ids = await prisma.assignment.findMany({
        where: like("title", "courseCode", "courseName", "description"),
        select,
        orderBy,
        take
      });
      break;
    case "project":
      ids = await prisma.project.findMany({
        where: like("title", "description", "nextAction"),
        select,
        orderBy,
        take
      });
      break;
    case "note":
      ids = await prisma.note.findMany({
        where: like("title", "body"),
        select,
        orderBy,
        take
      });
      break;
    case "tag":
      ids = await prisma.tag.findMany({
        where: like("name"),
        select,
        orderBy,
        take
      });
      break;
  }
  const items = (
    await Promise.all(ids.map((row) => loadSnapshot(entity, row.id)))
  )
    .filter((item): item is Record<string, unknown> => item !== null)
    .map(shorten);
  return { items, count: items.length };
}
