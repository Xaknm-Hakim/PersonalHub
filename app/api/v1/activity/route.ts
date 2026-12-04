import { z } from "zod";
import { apiError, okPage, requireApi } from "@/lib/http";
import { activityFeed, activityMeta } from "@/features/activity/service";
import { parse } from "@/lib/domain/validation";
import {
  activityMaximumDepth,
  pageOf,
  pageQuery,
  pageWindow,
  searchParamsObject
} from "@/lib/pagination";

const query = z
  .object({
    entity: z.enum(["task", "project", "assignment"]).optional(),
    since: z
      .string()
      .datetime({ offset: true, message: "Use an ISO 8601 date-time." })
      .optional(),
    ...pageQuery
  })
  .strict();

/**
 * Reconstructed activity history (not an audit log): created/completed events
 * derived from record timestamps, newest first. See features/activity/service.
 */
export async function GET(request: Request) {
  try {
    await requireApi(request, "read");
    const {
      limit = 20,
      cursor,
      since,
      entity
    } = parse(query, searchParamsObject(request.url));
    const window = pageWindow(cursor, limit, activityMaximumDepth);
    const { items, page } = pageOf(
      await activityFeed({
        offset: window.offset,
        limit: window.size,
        entity,
        since: since ? new Date(since) : undefined
      }),
      window
    );
    return okPage(items, page, activityMeta);
  } catch (error) {
    return apiError(error);
  }
}
