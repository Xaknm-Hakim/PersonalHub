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

/**
 * Pagination contract (identical for every paginated endpoint):
 *
 * - Each endpoint has a fixed maximum depth: the number of items reachable
 *   across all pages (10,000 for tasks and projects, 1,000 for activity).
 * - A page never extends past that depth; the final page is shortened.
 * - `nextCursor` is null when there are no more items or the depth is reached.
 * - A cursor is accepted only in the exact canonical form the API issues and
 *   only for an offset inside the endpoint's depth. Anything else is rejected
 *   with 422 VALIDATION_ERROR; it never silently returns an empty page.
 * - Cursors are not bound to an endpoint or filter set: a well-formed cursor
 *   from another list is accepted as a plain offset.
 */
export const listMaximumDepth = 10_000;
export const activityMaximumDepth = 1_000;

const cursorPrefix = "o1.";
const invalidCursor = () =>
  new ValidationError({ cursor: "Cursor is invalid." });

export function encodeCursor(offset: number) {
  return cursorPrefix + Buffer.from(String(offset)).toString("base64url");
}

/**
 * Accepts only the exact strings `encodeCursor` produces for offsets the API
 * can issue (1 up to, but excluding, the endpoint's depth). Base64URL
 * decoding in Node is lenient (it ignores padding, stray characters, and
 * non-zero trailing bits), so after decoding the cursor is re-encoded and must
 * match byte for byte. Padded, re-encoded, whitespace-laden, or otherwise
 * noncanonical variants are rejected.
 */
export function decodeCursor(
  cursor: string | undefined,
  maximumDepth = listMaximumDepth
) {
  if (cursor === undefined) return 0;
  if (
    !cursor.startsWith(cursorPrefix) ||
    cursor.length > 32 ||
    !/^[A-Za-z0-9_-]+$/.test(cursor.slice(cursorPrefix.length))
  )
    throw invalidCursor();
  const decoded = Buffer.from(
    cursor.slice(cursorPrefix.length),
    "base64url"
  ).toString("latin1");
  if (!/^[1-9]\d{0,4}$/.test(decoded)) throw invalidCursor();
  const offset = Number(decoded);
  if (offset >= maximumDepth || encodeCursor(offset) !== cursor)
    throw invalidCursor();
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

export type PageWindow = {
  /** Requested page size, echoed in `page.limit`. */
  limit: number;
  offset: number;
  /** Rows to show on this page: `limit`, shortened at the maximum depth. */
  size: number;
  maximumDepth: number;
};

/** Resolves a cursor and limit into the rows to fetch. Fetch `size + 1`. */
export function pageWindow(
  cursor: string | undefined,
  limit: number,
  maximumDepth = listMaximumDepth
): PageWindow {
  const offset = decodeCursor(cursor, maximumDepth);
  return {
    limit,
    offset,
    size: Math.max(0, Math.min(limit, maximumDepth - offset)),
    maximumDepth
  };
}

/** Turns rows fetched with `take: size + 1` into a page. */
export function pageOf<T>(rows: T[], window: PageWindow) {
  const nextOffset = window.offset + window.size;
  return {
    items: rows.slice(0, window.size),
    page: {
      limit: window.limit,
      nextCursor:
        rows.length > window.size && nextOffset < window.maximumDepth
          ? encodeCursor(nextOffset)
          : null
    } satisfies Page
  };
}

/** Converts URLSearchParams to an object, dropping empty values. */
export function searchParamsObject(url: string) {
  return Object.fromEntries(
    [...new URL(url).searchParams.entries()].filter(([, value]) => value !== "")
  );
}
