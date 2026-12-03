import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import {
  OwnerAlreadyExistsError,
  bootstrapOwner,
  loginOwner,
  revokeSession,
  validateSessionId,
  validateSessionToken
} from "@/lib/auth/owner";
import {
  createApiToken,
  listApiTokens,
  revokeApiToken,
  verifyApiBearer
} from "@/lib/auth/api-tokens";
import {
  assertDisposableDatabase,
  disposableDatabase
} from "./support/disposable-database";

disposableDatabase();

async function clearSecurityData() {
  await assertDisposableDatabase((sql) => prisma.$queryRawUnsafe(sql));
  await prisma.loginThrottle.deleteMany();
  await prisma.session.deleteMany();
  await prisma.apiToken.deleteMany();
  await prisma.owner.deleteMany();
}

describe("single-owner authentication", () => {
  beforeEach(clearSecurityData);
  afterAll(async () => prisma.$disconnect());

  it("bootstraps once, verifies a correct password, and rejects an incorrect password", async () => {
    await bootstrapOwner("correct horse battery staple");
    await expect(
      bootstrapOwner("a different sufficiently long password")
    ).rejects.toBeInstanceOf(OwnerAlreadyExistsError);

    const rejected = await loginOwner("wrong password", "test-client");
    expect(rejected).toEqual({ ok: false, reason: "INVALID_CREDENTIALS" });
    expect(await loginOwner("", "empty-client")).toEqual({
      ok: false,
      reason: "INVALID_CREDENTIALS"
    });

    const accepted = await loginOwner(
      "correct horse battery staple",
      "test-client"
    );
    expect(accepted.ok).toBe(true);
    if (!accepted.ok) throw new Error("Expected login to succeed.");
    expect(accepted.token).toMatch(/^phs1\./);
    expect(await validateSessionToken(accepted.token)).toMatchObject({
      ownerId: "owner"
    });
    const acceptedSession = await validateSessionToken(accepted.token);
    expect(await validateSessionId(acceptedSession!.id)).toMatchObject({
      id: acceptedSession!.id,
      ownerId: "owner"
    });
    const another = await loginOwner(
      "correct horse battery staple",
      "second-device"
    );
    expect(another).toMatchObject({ ok: true });
    if (!another.ok) throw new Error("Expected second login to succeed.");
    expect(another.token).not.toBe(accepted.token);
  });

  it("expires and revokes opaque sessions", async () => {
    await bootstrapOwner("correct horse battery staple");
    const login = await loginOwner(
      "correct horse battery staple",
      "test-client"
    );
    if (!login.ok) throw new Error("Expected login to succeed.");

    await prisma.session.updateMany({ data: { expiresAt: new Date(0) } });
    const expiredSession = await prisma.session.findFirst();
    expect(await validateSessionId(expiredSession!.id)).toBeNull();
    expect(await validateSessionToken(login.token)).toBeNull();

    const second = await loginOwner(
      "correct horse battery staple",
      "test-client"
    );
    if (!second.ok) throw new Error("Expected login to succeed.");
    const revokedSession = await validateSessionToken(second.token);
    await revokeSession(second.token);
    expect(await validateSessionId(revokedSession!.id)).toBeNull();
    expect(await validateSessionToken(second.token)).toBeNull();

    const stale = await loginOwner(
      "correct horse battery staple",
      "versioned-client"
    );
    if (!stale.ok) throw new Error("Expected login to succeed.");
    await prisma.owner.update({
      where: { id: "owner" },
      data: { authVersion: { increment: 1 } }
    });
    expect(await validateSessionToken(stale.token)).toBeNull();
  });

  it("temporarily throttles repeated login failures without permanent lockout", async () => {
    await bootstrapOwner("correct horse battery staple");
    for (let attempt = 0; attempt < 5; attempt++) {
      expect(
        await loginOwner("wrong password", "abusive-client")
      ).toMatchObject({
        ok: false
      });
    }
    expect(await loginOwner("wrong password", "abusive-client")).toEqual({
      ok: false,
      reason: "RATE_LIMITED"
    });
    await prisma.loginThrottle.updateMany({
      data: { blockedUntil: new Date(0) }
    });
    expect(
      await loginOwner("correct horse battery staple", "abusive-client")
    ).toMatchObject({ ok: true });
  });
});

describe("login throttling under concurrency", () => {
  beforeEach(clearSecurityData);

  it("cannot be bypassed by a burst of parallel wrong-password attempts", async () => {
    await bootstrapOwner("correct horse battery staple");
    const results = await Promise.all(
      Array.from({ length: 20 }, () =>
        loginOwner("wrong password", "burst-client")
      )
    );
    const verified = results.filter(
      (result) => !result.ok && result.reason === "INVALID_CREDENTIALS"
    );
    expect(verified).toHaveLength(5);
    expect(
      results.filter((result) => !result.ok && result.reason === "RATE_LIMITED")
    ).toHaveLength(15);
    // While blocked, even the correct password is refused without verification.
    expect(
      await loginOwner("correct horse battery staple", "burst-client")
    ).toEqual({ ok: false, reason: "RATE_LIMITED" });
    // Other clients are unaffected.
    expect(
      await loginOwner("correct horse battery staple", "other-client")
    ).toMatchObject({ ok: true });
  });

  it("starts a fresh window after the failure window expires", async () => {
    await bootstrapOwner("correct horse battery staple");
    for (let attempt = 0; attempt < 4; attempt++)
      await loginOwner("wrong password", "slow-client");
    await prisma.loginThrottle.updateMany({
      data: { windowStart: new Date(Date.now() - 16 * 60 * 1000) }
    });
    for (let attempt = 0; attempt < 5; attempt++)
      expect(await loginOwner("wrong password", "slow-client")).toEqual({
        ok: false,
        reason: "INVALID_CREDENTIALS"
      });
    expect(await loginOwner("wrong password", "slow-client")).toEqual({
      ok: false,
      reason: "RATE_LIMITED"
    });
  });
});

describe("login throttling with a non-UTC database session", () => {
  beforeEach(clearSecurityData);
  afterAll(async () => {
    const [{ name }] = await prisma.$queryRaw<
      { name: string }[]
    >`SELECT current_database() AS name`;
    await prisma.$executeRawUnsafe(`ALTER DATABASE "${name}" RESET timezone`);
    await prisma.$disconnect();
  });

  it("blocks and expires correctly regardless of the session TimeZone", async () => {
    const [{ name }] = await prisma.$queryRaw<
      { name: string }[]
    >`SELECT current_database() AS name`;
    await prisma.$executeRawUnsafe(
      `ALTER DATABASE "${name}" SET timezone TO 'Pacific/Kiritimati'`
    );
    // New connections pick up the database default.
    await prisma.$disconnect();
    const [{ zone }] = await prisma.$queryRaw<
      { zone: string }[]
    >`SELECT current_setting('TimeZone') AS zone`;
    expect(zone).toBe("Pacific/Kiritimati");

    await bootstrapOwner("correct horse battery staple");
    for (let attempt = 0; attempt < 5; attempt++)
      expect(await loginOwner("wrong password", "tz-client")).toEqual({
        ok: false,
        reason: "INVALID_CREDENTIALS"
      });
    expect(await loginOwner("wrong password", "tz-client")).toEqual({
      ok: false,
      reason: "RATE_LIMITED"
    });
    const row = await prisma.loginThrottle.findUniqueOrThrow({
      where: { key: "tz-client" }
    });
    const blockMs = row.blockedUntil!.getTime() - Date.now();
    expect(blockMs).toBeGreaterThan(4 * 60 * 1000);
    expect(blockMs).toBeLessThanOrEqual(5 * 60 * 1000);
    await prisma.loginThrottle.updateMany({
      data: { blockedUntil: new Date(Date.now() - 1000) }
    });
    expect(
      await loginOwner("correct horse battery staple", "tz-client")
    ).toMatchObject({ ok: true });
  });
});

describe("owner API tokens", () => {
  beforeEach(clearSecurityData);

  it("shows a random credential once, stores only its digest, and lists metadata", async () => {
    await bootstrapOwner("correct horse battery staple");
    const issued = await createApiToken({
      name: "Quickshell",
      scopes: ["read"]
    });
    const stored = await prisma.apiToken.findUniqueOrThrow({
      where: { id: issued.token.id }
    });

    expect(issued.plaintext).toMatch(/^phv1\./);
    expect(stored.secretHash).not.toContain(issued.plaintext);
    expect(JSON.stringify(await listApiTokens())).not.toContain(
      issued.plaintext
    );
    expect(
      await verifyApiBearer(`Bearer ${issued.plaintext}`, "read")
    ).toMatchObject({ tokenId: issued.token.id, scopes: ["read"] });
  });

  it("rejects malformed, unknown, revoked, expired, and insufficient-scope tokens", async () => {
    await bootstrapOwner("correct horse battery staple");
    const readOnly = await createApiToken({ name: "Reader", scopes: ["read"] });

    await expect(verifyApiBearer("Basic abc", "read")).rejects.toMatchObject({
      code: "UNAUTHORIZED"
    });
    await expect(
      verifyApiBearer(
        "Bearer phv1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
        "read"
      )
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(
      verifyApiBearer(`Bearer ${readOnly.plaintext}`, "write")
    ).rejects.toMatchObject({ code: "INSUFFICIENT_SCOPE" });

    await revokeApiToken(readOnly.token.id);
    await expect(
      verifyApiBearer(`Bearer ${readOnly.plaintext}`, "read")
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });

    const expired = await createApiToken({
      name: "Expired",
      scopes: ["read", "write"],
      expiresAt: new Date(0)
    });
    await expect(
      verifyApiBearer(`Bearer ${expired.plaintext}`, "read")
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
});
