"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  apiScopes,
  createApiToken,
  revokeApiToken,
  type ApiScope
} from "@/lib/auth/api-tokens";
import { revokeAllRemoteMcpGrants, revokeGrant } from "@/lib/remote-mcp/oauth";
import { setControl } from "@/lib/remote-mcp/control";
import { undoAgentWrite, UndoRefused } from "@/lib/remote-mcp/write";
import { logEvent } from "@/lib/logging";
import { remoteMcpEnabled } from "@/lib/remote-mcp/config";
import { requireOwnerAction } from "@/lib/auth/web-session";
import { setGoogleAutomaticSync } from "@/services/integrations/google/auto-sync";

export type TokenFormState = {
  message?: string;
  plaintext?: string;
  resultId?: string;
};

export async function createApiTokenAction(
  _previous: TokenFormState,
  form: FormData
): Promise<TokenFormState> {
  await requireOwnerAction();
  const scopes = form
    .getAll("scopes")
    .map(String)
    .filter((scope): scope is ApiScope =>
      apiScopes.includes(scope as ApiScope)
    );
  const expiryDays = String(form.get("expiryDays") ?? "");
  const allowedExpiryDays = ["", "30", "90", "365"];
  if (!allowedExpiryDays.includes(expiryDays))
    return { message: "Choose a valid expiration period." };
  try {
    const expiresAt = expiryDays
      ? new Date(Date.now() + Number(expiryDays) * 24 * 60 * 60 * 1000)
      : null;
    const issued = await createApiToken({
      name: String(form.get("name") ?? ""),
      scopes,
      expiresAt
    });
    revalidatePath("/settings");
    return {
      plaintext: issued.plaintext,
      message: "Copy this token now. It will not be shown again.",
      resultId: issued.token.id
    };
  } catch {
    return {
      message: "Could not create the token. Check its name and scopes."
    };
  }
}

export async function revokeApiTokenAction(form: FormData) {
  await requireOwnerAction();
  await revokeApiToken(String(form.get("id") ?? ""));
  revalidatePath("/settings");
}

export async function setGoogleAutomaticSyncAction(form: FormData) {
  await requireOwnerAction();
  await setGoogleAutomaticSync(String(form.get("enabled") ?? "") === "true");
  revalidatePath("/settings");
}

export async function revokeRemoteMcpGrantAction(form: FormData) {
  await requireOwnerAction();
  if (!remoteMcpEnabled()) return;
  await revokeGrant(String(form.get("id") ?? ""));
  revalidatePath("/settings");
}

/** Owner kill switch: pause or resume remote access, or only its writes. */
export async function setRemoteMcpControlAction(form: FormData) {
  await requireOwnerAction();
  if (!remoteMcpEnabled()) return;
  const which = String(form.get("which") ?? "");
  const paused = form.get("paused") === "true";
  if (which === "access") await setControl({ accessPaused: paused });
  else if (which === "writes") await setControl({ writesPaused: paused });
  revalidatePath("/settings");
}

export async function revokeAllRemoteMcpGrantsAction() {
  await requireOwnerAction();
  if (!remoteMcpEnabled()) return;
  const count = await revokeAllRemoteMcpGrants();
  logEvent("warn", "remote_mcp_all_grants_revoked", { count });
  revalidatePath("/settings");
}

export async function undoAgentWriteAction(form: FormData) {
  await requireOwnerAction();
  if (!remoteMcpEnabled()) return;
  try {
    await undoAgentWrite(String(form.get("id") ?? ""));
  } catch (error) {
    if (!(error instanceof UndoRefused)) throw error;
    redirect(`/settings?undo=${encodeURIComponent(error.message)}`);
  }
  revalidatePath("/settings");
  revalidatePath("/tasks");
}
