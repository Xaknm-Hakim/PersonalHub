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

  const staleRows = (count: number, prefix: string, at: Date) =>
    prisma.loginThrottle.createMany({
      data: Array.from({ length: count }, (_, index) => ({
        key: `${prefix}-${index}`,
        windowStart: at,
        failureCount: 1,
        updatedAt: at
      }))
    });

  it("deletes a bounded batch per run and drains a backlog over several runs", async () => {
    const now = new Date();
    await staleRows(7, "backlog", new Date(now.getTime() - 48 * 3600 * 1000));
    expect(await pruneExpiredAuthState(now, 3)).toEqual({
      sessions: 0,
      throttles: 3
    });
    expect(await prisma.loginThrottle.count()).toBe(4);
    expect((await pruneExpiredAuthState(now, 3)).throttles).toBe(3);
    expect((await pruneExpiredAuthState(now, 3)).throttles).toBe(1);
    expect(await prisma.loginThrottle.count()).toBe(0);
  });

  it("skips rows a concurrent login holds instead of waiting for them", async () => {
    const now = new Date();
    await staleRows(3, "held", new Date(now.getTime() - 48 * 3600 * 1000));
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const lockTaken = new Promise<void>((resolve) => (locked = resolve));
    const holder = prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT "key" FROM "LoginThrottle" WHERE "key" = 'held-0' FOR UPDATE`;
        locked();
        await released;
      },
      { timeout: 10_000 }
    );
    await lockTaken;
    const started = Date.now();
    const result = await pruneExpiredAuthState(now);
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(result.throttles).toBe(2);
    release();
    await holder;
    expect(
      (await prisma.loginThrottle.findMany()).map((row) => row.key)
    ).toEqual(["held-0"]);
  });

  it("compares timestamps in UTC whatever the session time zone", async () => {
    const now = new Date();
    // 23 hours old: not yet stale. A time-zone slip of a few hours would
    // wrongly delete it (or, for 25 hours, wrongly keep it).
    await staleRows(1, "fresh", new Date(now.getTime() - 23 * 3600 * 1000));
    await staleRows(1, "stale", new Date(now.getTime() - 25 * 3600 * 1000));
    const [{ name }] = await prisma.$queryRaw<
      { name: string }[]
    >`SELECT current_database() AS name`;
    try {
      for (const zone of ["Pacific/Kiritimati", "America/Adak"]) {
        await prisma.$executeRawUnsafe(
          `ALTER DATABASE "${name}" SET timezone TO '${zone}'`
        );
        // New connections pick up the database default.
        await prisma.$disconnect();
        const [{ current }] = await prisma.$queryRaw<
          { current: string }[]
        >`SELECT current_setting('TimeZone') AS current`;
        expect(current).toBe(zone);
        expect(await pruneExpiredAuthState(now)).toMatchObject({
          throttles: zone === "Pacific/Kiritimati" ? 1 : 0
        });
      }
    } finally {
      await prisma.$executeRawUnsafe(`ALTER DATABASE "${name}" RESET timezone`);
      await prisma.$disconnect();
    }
    expect(
      (await prisma.loginThrottle.findMany()).map((row) => row.key)
    ).toEqual(["fresh-0"]);
  });
});
