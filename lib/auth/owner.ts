import { randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  generateSessionToken,
  hashOpaqueToken,
  hashPassword,
  verifyPassword
} from "@/lib/auth/crypto";
import { logEvent } from "@/lib/logging";

const ownerId = "owner";
const sessionLifetimeMs = 30 * 24 * 60 * 60 * 1000;
const throttleWindowMs = 15 * 60 * 1000;
const throttleBlockMs = 5 * 60 * 1000;
const maximumFailures = 5;
const dummyPasswordHash = hashPassword(randomBytes(32).toString("base64url"));

export class OwnerAlreadyExistsError extends Error {
  constructor() {
    super("The owner is already configured.");
    this.name = "OwnerAlreadyExistsError";
  }
}

export function validateOwnerPassword(password: string) {
  if (password.length < 12 || password.length > 1024)
    throw new Error("Owner password must be between 12 and 1024 characters.");
}

export async function bootstrapOwner(password: string) {
  validateOwnerPassword(password);
  if (await prisma.owner.findUnique({ where: { id: ownerId } }))
    throw new OwnerAlreadyExistsError();
  const passwordHash = await hashPassword(password);
  try {
    return await prisma.owner.create({
      data: { id: ownerId, passwordHash }
    });
  } catch (error) {
    if (await prisma.owner.findUnique({ where: { id: ownerId } }))
      throw new OwnerAlreadyExistsError();
    throw error;
  }
}

type ThrottleRow = { failureCount: number; blockedUntil: Date | null };

/**
 * Atomically reserves one login attempt for a client key before the password
 * is checked. A single upsert serializes concurrent attempts on the row lock,
 * so a burst of parallel requests cannot all pass a separate "is blocked?"
 * read before any failure is recorded.
 *
 * - An active block is returned unchanged (attempts during a block are refused
 *   without extending it and without verifying the password).
 * - An expired window or an expired block starts a fresh window.
 * - Otherwise the attempt is counted, and exceeding the limit starts a block.
 *
 * A successful login deletes the key, so the owner is never penalised for
 * attempts that preceded a correct password.
 */
async function reserveLoginAttempt(key: string, now: Date) {
  // Prisma stores DateTime as UTC in "timestamp without time zone" columns.
  // Convert explicitly so the comparison never depends on the session TimeZone.
  const utc = (value: Date) =>
    Prisma.sql`(CAST(${value.toISOString()} AS timestamptz) AT TIME ZONE 'UTC')`;
  const current = utc(now);
  const windowStartedBefore = utc(new Date(now.getTime() - throttleWindowMs));
  const blockUntil = utc(new Date(now.getTime() + throttleBlockMs));
  const rows = await prisma.$queryRaw<ThrottleRow[]>`
    INSERT INTO "LoginThrottle" ("key", "windowStart", "failureCount", "blockedUntil", "updatedAt")
    VALUES (${key}, ${current}, 1, NULL, ${current})
    ON CONFLICT ("key") DO UPDATE SET
      "windowStart" = CASE
        WHEN "LoginThrottle"."blockedUntil" > ${current} THEN "LoginThrottle"."windowStart"
        WHEN "LoginThrottle"."blockedUntil" IS NOT NULL
          OR "LoginThrottle"."windowStart" <= ${windowStartedBefore} THEN ${current}
        ELSE "LoginThrottle"."windowStart" END,
      "failureCount" = CASE
        WHEN "LoginThrottle"."blockedUntil" > ${current} THEN "LoginThrottle"."failureCount"
        WHEN "LoginThrottle"."blockedUntil" IS NOT NULL
          OR "LoginThrottle"."windowStart" <= ${windowStartedBefore} THEN 1
        ELSE "LoginThrottle"."failureCount" + 1 END,
      "blockedUntil" = CASE
        WHEN "LoginThrottle"."blockedUntil" > ${current} THEN "LoginThrottle"."blockedUntil"
        WHEN "LoginThrottle"."blockedUntil" IS NOT NULL
          OR "LoginThrottle"."windowStart" <= ${windowStartedBefore} THEN NULL
        WHEN "LoginThrottle"."failureCount" + 1 > ${maximumFailures} THEN ${blockUntil}
        ELSE NULL END,
      "updatedAt" = ${current}
    RETURNING "failureCount", "blockedUntil"`;
  const row = rows[0];
  return Boolean(row?.blockedUntil && row.blockedUntil > now);
}

export type LoginResult =
  | { ok: true; token: string; expiresAt: Date }
  | { ok: false; reason: "INVALID_CREDENTIALS" | "RATE_LIMITED" };

export async function loginOwner(
  password: string,
  throttleKey: string
): Promise<LoginResult> {
  const now = new Date();
  if (await reserveLoginAttempt(throttleKey, now)) {
    logEvent("warn", "login_rate_limited");
    return { ok: false, reason: "RATE_LIMITED" };
  }

  const owner = await prisma.owner.findUnique({ where: { id: ownerId } });
  const valid = await verifyPassword(
    password.slice(0, 1025),
    owner?.passwordHash ?? (await dummyPasswordHash)
  );
  if (!owner || password.length > 1024 || !valid) {
    logEvent("warn", "login_failed");
    return { ok: false, reason: "INVALID_CREDENTIALS" };
  }

  await prisma.loginThrottle.deleteMany({ where: { key: throttleKey } });
  const token = generateSessionToken();
  const expiresAt = new Date(now.getTime() + sessionLifetimeMs);
  await prisma.session.create({
    data: {
      tokenHash: hashOpaqueToken(token),
      ownerId: owner.id,
      authVersion: owner.authVersion,
      expiresAt
    }
  });
  logEvent("info", "login_succeeded");
  return { ok: true, token, expiresAt };
}

export async function validateSessionToken(token: string) {
  if (!/^phs1\.[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const now = new Date();
  const session = await prisma.session.findUnique({
    where: { tokenHash: hashOpaqueToken(token) },
    include: { owner: { select: { authVersion: true } } }
  });
  if (
    !session ||
    session.expiresAt <= now ||
    session.authVersion !== session.owner.authVersion
  ) {
    if (session)
      await prisma.session
        .delete({ where: { id: session.id } })
        .catch(() => {});
    return null;
  }
  if (now.getTime() - session.lastSeenAt.getTime() > 60 * 60 * 1000)
    await prisma.session.update({
      where: { id: session.id },
      data: { lastSeenAt: now }
    });
  return {
    id: session.id,
    ownerId: session.ownerId,
    expiresAt: session.expiresAt
  };
}

export async function validateSessionId(id: string) {
  if (!/^[A-Za-z0-9_-]{1,191}$/.test(id)) return null;
  const session = await prisma.session.findUnique({
    where: { id },
    include: { owner: { select: { authVersion: true } } }
  });
  if (
    !session ||
    session.expiresAt <= new Date() ||
    session.authVersion !== session.owner.authVersion
  )
    return null;
  return {
    id: session.id,
    ownerId: session.ownerId,
    expiresAt: session.expiresAt
  };
}

export async function revokeSession(token: string) {
  if (!token) return;
  await prisma.session.deleteMany({
    where: { tokenHash: hashOpaqueToken(token) }
  });
}

export async function ownerIsConfigured() {
  return Boolean(await prisma.owner.findUnique({ where: { id: ownerId } }));
}
