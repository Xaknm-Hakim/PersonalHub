import { z } from "zod";
import { apiError, okPage, requireApi } from "@/lib/http";
import { activityFeed } from "@/features/activity/service";
import { parse } from "@/lib/domain/validation";
import {
  decodeCursor,
  maximumPageSize,
  pageOf,
  pageQuery,
  searchParamsObject
} from "@/lib/pagination";

const activityMaximumOffset = 1_000;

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

/** Recent created/completed events derived from record timestamps, newest first. */
export async function GET(request: Request) {
  try {
    await requireApi(request, "read");
    const {
      limit = 20,
      cursor,
      since,
      entity
    } = parse(query, searchParamsObject(request.url));
    const offset = decodeCursor(cursor);
    const size = Math.min(limit, maximumPageSize);
    const { items, page } = pageOf(
      offset >= activityMaximumOffset
        ? []
        : await activityFeed({
            offset,
            limit: size,
            entity,
            since: since ? new Date(since) : undefined
          }),
      offset,
      size
    );
    return okPage(items, {
      ...page,
      nextCursor:
        offset + size >= activityMaximumOffset ? null : page.nextCursor
    });
  } catch (error) {
    return apiError(error);
  }
}
