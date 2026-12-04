"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { pruneExpiredAuthStateQuietly } from "@/lib/auth/maintenance";
import { loginOwner } from "@/lib/auth/owner";
import {
  clearCurrentSession,
  loginThrottleKey,
  requireOwnerAction,
  setSessionCookie
} from "@/lib/auth/web-session";
import { logEvent } from "@/lib/logging";
import { assertSameOrigin } from "@/lib/security/origin";

export type LoginState = { message?: string };

const failurePruneProbability = 0.05;

export async function loginAction(
  _previous: LoginState,
  formData: FormData
): Promise<LoginState> {
  assertSameOrigin(
    await headers(),
    process.env.PERSONALHUB_TRUST_PROXY === "true"
  );
  const password = String(formData.get("password") ?? "");
  if (!password) return { message: "Enter the owner password." };
  const result = await loginOwner(password, await loginThrottleKey());
  // A distributed attacker creates one throttle row per address while the
  // owner may not log in for weeks, so prune occasionally on failures too.
  if (!result.ok && Math.random() < failurePruneProbability)
    await pruneExpiredAuthStateQuietly();
  if (!result.ok)
    return {
      message:
        result.reason === "RATE_LIMITED"
          ? "Too many attempts. Wait five minutes and try again."
          : "The password is incorrect."
    };
  await setSessionCookie(result.token, result.expiresAt);
  // Owner logins are rare, so this keeps auth tables bounded without a
  // scheduler. Cleanup deletes in bounded batches and delays the login by at
  // most authPruneLimits.requestBudgetMs (lib/auth/maintenance.ts).
  await pruneExpiredAuthStateQuietly();
  redirect("/");
}

export async function logoutAction() {
  await requireOwnerAction();
  await clearCurrentSession();
  logEvent("info", "logout_succeeded");
  redirect("/login");
}
