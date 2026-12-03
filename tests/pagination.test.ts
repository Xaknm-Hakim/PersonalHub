import { describe, expect, it } from "vitest";
import {
  decodeCursor,
  encodeCursor,
  maximumOffset,
  pageOf
} from "@/lib/pagination";
import { ValidationError } from "@/lib/domain/dates";

describe("opaque pagination cursors", () => {
  it("round-trips offsets and treats a missing cursor as the first page", () => {
    expect(decodeCursor(undefined)).toBe(0);
    for (const offset of [0, 1, 50, maximumOffset])
      expect(decodeCursor(encodeCursor(offset))).toBe(offset);
  });

  it("rejects tampered, oversized, or foreign cursors", () => {
    for (const cursor of [
      "",
      "50",
      "o1.",
      "o1.LTE",
      encodeCursor(maximumOffset + 1),
      `o1.${Buffer.from("1e3").toString("base64url")}`,
      `o1.${"A".repeat(40)}`
    ])
      expect(() => decodeCursor(cursor)).toThrow(ValidationError);
  });

  it("reports a next cursor only when another row exists", () => {
    expect(pageOf([1, 2, 3], 0, 2)).toEqual({
      items: [1, 2],
      page: { limit: 2, nextCursor: encodeCursor(2) }
    });
    expect(pageOf([1, 2], 0, 2).page.nextCursor).toBeNull();
    expect(pageOf([1, 2, 3], maximumOffset, 2).page.nextCursor).toBeNull();
  });
});
