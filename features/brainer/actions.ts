"use server";

import { requireOwnerAction } from "@/lib/auth/web-session";
import { mutationSuccess, type MutationResult } from "@/lib/mutations";
import { revalidateWorkspace } from "@/lib/revalidation";
import { setBrainerPriority } from "@/features/brainer/service";

const priorityValues = ["low", "medium", "high", "urgent"];

/** Brainer drag or inspector change: priority only. Also used for the drag undo. */
export async function setBrainerPriorityAction(
  kind: string,
  id: string,
  priority: string
): Promise<MutationResult> {
  await requireOwnerAction();
  if (kind !== "task" && kind !== "assignment") {
    return { ok: false, message: "Unknown item type." };
  }
  if (!priorityValues.includes(priority) || !id || id.length > 64) {
    return { ok: false, message: "That priority is not valid." };
  }
  try {
    await setBrainerPriority(kind, id, priority);
    revalidateWorkspace();
    return mutationSuccess("Priority saved.");
  } catch {
    return {
      ok: false,
      message: "Could not save this priority. Please try again."
    };
  }
}
