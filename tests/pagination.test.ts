import { describe, expect, it } from "vitest";
import {
  activityMaximumDepth,
  decodeCursor,
  encodeCursor,
  listMaximumDepth,
  pageOf,
  pageWindow
} from "@/lib/pagination";
import { ValidationError } from "@/lib/domain/dates";

describe("opaque pagination cursors", () => {
  it("round-trips offsets inside the depth and treats no cursor as page one", () => {
    expect(decodeCursor(undefined)).toBe(0);
    for (const offset of [0, 1, 50, listMaximumDepth - 1])
      expect(decodeCursor(encodeCursor(offset))).toBe(offset);
    expect(
      decodeCursor(encodeCursor(activityMaximumDepth - 1), activityMaximumDepth)
    ).toBe(activityMaximumDepth - 1);
  });

  it("rejects tampered, foreign, or out-of-depth cursors instead of returning empty pages", () => {
    for (const cursor of [
      "",
      "50",
      "o1.",
      "o1.LTE",
      `o1.${Buffer.from("007").toString("base64url")}`,
      encodeCursor(listMaximumDepth),
      `o1.${Buffer.from("1e3").toString("base64url")}`,
      `o1.${"A".repeat(40)}`
    ])
      expect(() => decodeCursor(cursor), cursor).toThrow(ValidationError);
    // The same contract applies to the shallower activity depth.
    for (const offset of [activityMaximumDepth, 5_000, listMaximumDepth - 1])
      expect(() =>
        decodeCursor(encodeCursor(offset), activityMaximumDepth)
      ).toThrow(ValidationError);
  });
});

describe("page windows", () => {
  it("shortens the final page at the maximum depth", () => {
    expect(pageWindow(encodeCursor(990), 20, 1_000)).toEqual({
      limit: 20,
      offset: 990,
      size: 10,
      maximumDepth: 1_000
    });
    expect(pageWindow(undefined, 20, 1_000).size).toBe(20);
  });

  it("issues a next cursor only when more rows exist inside the depth", () => {
    const first = pageWindow(undefined, 2, 1_000);
    expect(pageOf([1, 2, 3], first)).toEqual({
      items: [1, 2],
      page: { limit: 2, nextCursor: encodeCursor(2) }
    });
    expect(pageOf([1, 2], first).page.nextCursor).toBeNull();
    const last = pageWindow(encodeCursor(990), 20, 1_000);
    const rows = Array.from({ length: 11 }, (_, index) => index);
    const page = pageOf(rows, last);
    expect(page.items).toHaveLength(10);
    expect(page.page).toEqual({ limit: 20, nextCursor: null });
  });

  it("never issues a cursor that the same endpoint would reject", () => {
    for (const depth of [activityMaximumDepth, listMaximumDepth])
      for (const limit of [1, 7, 20, 100]) {
        let cursor: string | undefined;
        let pages = 0;
        while (pages < 20_000) {
          const window = pageWindow(cursor, limit, depth);
          const next = pageOf(Array.from({ length: window.size + 1 }), window)
            .page.nextCursor;
          if (!next) break;
          expect(() => decodeCursor(next, depth)).not.toThrow();
          cursor = next;
          pages++;
        }
        expect(pages).toBe(Math.ceil(depth / limit) - 1);
      }
  });
});
