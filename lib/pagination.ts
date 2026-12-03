import { z } from "zod";
import { ValidationError } from "@/lib/domain/dates";

/**
 * Opaque offset cursors for read-only list endpoints.
 *
 * PersonalHub is a single-owner dataset measured in hundreds or low thousands
 * of rows, and several list orders use nullable date columns, where keyset
 * pagination is error-prone. An offset wrapped in an opaque token keeps the
 * contract stable if the implementation changes later. Clients must treat the
 * cursor as opaque and must not construct it.
 */
export const maximumPageSize = 100;
export const maximumOffset = 10_000;

const cursorPrefix = "o1.";

export function encodeCursor(offset: number) {
  return cursorPrefix + Buffer.from(String(offset)).toString("base64url");
}

export function decodeCursor(cursor: string | undefined) {
  if (cursor === undefined) return 0;
  if (!cursor.startsWith(cursorPrefix) || cursor.length > 32)
    throw new ValidationError({ cursor: "Cursor is invalid." });
  const decoded = Buffer.from(
    cursor.slice(cursorPrefix.length),
    "base64url"
  ).toString();
  if (!/^\d{1,5}$/.test(decoded))
    throw new ValidationError({ cursor: "Cursor is invalid." });
  const offset = Number(decoded);
  if (offset > maximumOffset)
    throw new ValidationError({ cursor: "Cursor is invalid." });
  return offset;
}

export const pageQuery = {
  limit: z.coerce
    .number({ invalid_type_error: "Limit must be a number." })
    .int("Limit must be a whole number.")
    .min(1, "Limit must be at least 1.")
    .max(maximumPageSize, `Limit must be at most ${maximumPageSize}.`)
    .optional(),
  cursor: z.string().max(32).optional()
};

export type Page = { limit: number; nextCursor: string | null };

/**
 * Applies limit/offset to a list fetched with `take: limit + 1`, returning
 * the visible items and the cursor for the following page.
 */
export function pageOf<T>(rows: T[], offset: number, limit: number) {
  const hasMore = rows.length > limit;
  const nextOffset = offset + limit;
  return {
    items: rows.slice(0, limit),
    page: {
      limit,
      nextCursor:
        hasMore && nextOffset <= maximumOffset ? encodeCursor(nextOffset) : null
    } satisfies Page
  };
}

/** Converts URLSearchParams to an object, dropping empty values. */
export function searchParamsObject(url: string) {
  return Object.fromEntries(
    [...new URL(url).searchParams.entries()].filter(([, value]) => value !== "")
  );
}
