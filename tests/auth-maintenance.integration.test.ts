import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { bootstrapOwner, loginOwner } from "@/lib/auth/owner";
import { pruneExpiredAuthState } from "@/lib/auth/maintenance";
import {
  assertDisposableDatabase,
  disposableDatabase
} from "./support/disposable-database";

disposableDatabase();

describe("authentication state pruning", () => {
  beforeEach(async () => {
    await assertDisposableDatabase((sql) => prisma.$queryRawUnsafe(sql));
    await prisma.loginThrottle.deleteMany();
    await prisma.session.deleteMany();
    await prisma.apiToken.deleteMany();
    await prisma.owner.deleteMany();
    await bootstrapOwner("correct horse battery staple");
  });
  afterAll(async () => prisma.$disconnect());

  it("removes only expired sessions and stale, unblocked throttle rows", async () => {
    const now = new Date();
    const live = await loginOwner("correct horse battery staple", "live");
    const expired = await loginOwner("correct horse battery staple", "old");
    if (!live.ok || !expired.ok) throw new Error("Expected logins.");
    const sessions = await prisma.session.findMany({
      orderBy: { createdAt: "asc" }
    });
    await prisma.session.update({
      where: { id: sessions[1].id },
      data: { expiresAt: new Date(now.getTime() - 1000) }
    });
    const dayAgo = new Date(now.getTime() - 25 * 60 * 60 * 1000);
    await prisma.$executeRaw`INSERT INTO "LoginThrottle" ("key","windowStart","failureCount","blockedUntil","updatedAt") VALUES
      ('stale', ${dayAgo}, 2, NULL, ${dayAgo}),
      ('stale-expired-block', ${dayAgo}, 6, ${dayAgo}, ${dayAgo}),
      ('stale-active-block', ${dayAgo}, 6, ${new Date(now.getTime() + 60_000)}, ${dayAgo}),
      ('recent', ${now}, 1, NULL, ${now})`;

    expect(await pruneExpiredAuthState(now)).toEqual({
      sessions: 1,
      throttles: 2
    });
    expect(
      (await prisma.session.findMany()).map((session) => session.id)
    ).toEqual([sessions[0].id]);
    expect(
      (await prisma.loginThrottle.findMany({ orderBy: { key: "asc" } })).map(
        (row) => row.key
      )
    ).toEqual(["recent", "stale-active-block"]);
    expect(await pruneExpiredAuthState(now)).toEqual({
      sessions: 0,
      throttles: 0
    });
  });
});
