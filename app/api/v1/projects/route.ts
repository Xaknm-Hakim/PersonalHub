import { z } from "zod";
import { apiError, okPage, requireApi } from "@/lib/http";
import {
  findProjectsPage,
  projectProgress,
  projectSummaryDto
} from "@/features/projects/service";
import { priorities, projectStatuses, projectTypes } from "@/lib/domain/status";
import { parse } from "@/lib/domain/validation";
import {
  pageOf,
  pageQuery,
  pageWindow,
  searchParamsObject
} from "@/lib/pagination";

const query = z
  .object({
    status: z.enum(projectStatuses).optional(),
    type: z.enum(projectTypes).optional(),
    priority: z.enum(priorities).optional(),
    q: z.string().trim().max(300).optional(),
    ...pageQuery
  })
  .strict();

/** Paginated project summaries with task progress, most recently updated first. */
export async function GET(request: Request) {
  try {
    await requireApi(request, "read");
    const {
      limit = 50,
      cursor,
      ...filters
    } = parse(query, searchParamsObject(request.url));
    const window = pageWindow(cursor, limit);
    const { items, page } = pageOf(
      await findProjectsPage(filters, window.offset, window.size),
      window
    );
    const progress = await projectProgress(items.map((project) => project.id));
    return okPage(
      items.map((project) =>
        projectSummaryDto(project, progress.get(project.id)!)
      ),
      page
    );
  } catch (error) {
    return apiError(error);
  }
}
