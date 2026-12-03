import { apiError, jsonBody, ok, okPage, requireApi } from "@/lib/http";
import {
  createTask,
  findTasks,
  findTasksPage,
  taskDto
} from "@/features/tasks/service";
import { priorities, taskStatuses } from "@/lib/domain/status";
import { id, parse } from "@/lib/domain/validation";
import {
  decodeCursor,
  pageOf,
  pageQuery,
  searchParamsObject
} from "@/lib/pagination";
import { z } from "zod";
const query = z
  .object({
    status: z.enum(taskStatuses).optional(),
    priority: z.enum(priorities).optional(),
    q: z.string().trim().max(300).optional(),
    tagId: id.optional(),
    projectId: id.optional(),
    ...pageQuery
  })
  .strict();
/**
 * Without `limit` or `cursor` the legacy unpaginated array is returned for
 * backward compatibility. With either, the response adds a `page` object.
 */
export async function GET(request: Request) {
  try {
    await requireApi(request, "read");
    const { limit, cursor, ...filters } = parse(
      query,
      searchParamsObject(request.url)
    );
    if (limit === undefined && cursor === undefined)
      return ok((await findTasks(filters)).map((task) => taskDto(task)));
    const offset = decodeCursor(cursor);
    const size = limit ?? 50;
    const { items, page } = pageOf(
      await findTasksPage(filters, offset, size),
      offset,
      size
    );
    return okPage(
      items.map((task) => taskDto(task)),
      page
    );
  } catch (error) {
    return apiError(error);
  }
}
export async function POST(request: Request) {
  try {
    await requireApi(request, "write");
    return ok(taskDto(await createTask(await jsonBody(request))), 201);
  } catch (error) {
    return apiError(error);
  }
}
