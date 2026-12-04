import { afterAll, describe, expect, it } from "vitest";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { checkDatabase, healthTimeouts } from "@/lib/health";
import { GET as health } from "@/app/api/health/route";
import {
  assertDisposableDatabase,
  disposableDatabase
} from "./support/disposable-database";

disposableDatabase();

describe("health probe against PostgreSQL", () => {
  afterAll(async () => prisma.$disconnect());

  it("reports ok against a healthy database", async () => {
    await assertDisposableDatabase((sql) => prisma.$queryRawUnsafe(sql));
    const response = await health();
    expect(response.status).toBe(200);
  });

  it("has PostgreSQL cancel a slow probe server-side instead of leaving it running", async () => {
    const started = Date.now();
    await expect(
      checkDatabase(Prisma.sql`SELECT pg_sleep(30)`)
    ).rejects.toBeTruthy();
    const elapsed = Date.now() - started;
    expect(elapsed).toBeLessThan(healthTimeouts.transactionMs + 500);
    // The backend is no longer executing the sleep: it was cancelled, not
    // merely abandoned by the HTTP layer.
    const running = await prisma.$queryRaw<{ count: bigint }[]>`
      SELECT count(*)::bigint AS count FROM pg_stat_activity
      WHERE query LIKE '%pg_sleep(30)%' AND state = 'active'
        AND pid <> pg_backend_pid()`;
    expect(Number(running[0].count)).toBe(0);
  });

  it("does not leak the probe's statement_timeout to other queries", async () => {
    for (let attempt = 0; attempt < 5; attempt++) {
      await checkDatabase();
      const [{ statement_timeout }] = await prisma.$queryRaw<
        { statement_timeout: string }[]
      >`SHOW statement_timeout`;
      expect(statement_timeout).toBe("0");
    }
  });
});
