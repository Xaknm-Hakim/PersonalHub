"use server";

import { requireOwnerAction } from "@/lib/auth/web-session";
import { mutationSuccess, type MutationResult } from "@/lib/mutations";
import { revalidateWorkspace } from "@/lib/revalidation";
import { isDayKey, isPrayerKey } from "@/lib/prayer/prayers";
import {
  makeUpDebt,
  PrayerError,
  setPrayerDone
} from "@/features/prayers/service";

const failure = (message: string): MutationResult => ({ ok: false, message });

export async function setPrayerDoneAction(
  day: string,
  prayer: string,
  done: boolean
): Promise<MutationResult> {
  await requireOwnerAction();
  if (!isDayKey(day) || !isPrayerKey(prayer))
    return failure("That prayer is not valid.");
  try {
    await setPrayerDone(day, prayer, done);
    revalidateWorkspace();
    return mutationSuccess(done ? "Prayer ticked." : "Prayer unticked.");
  } catch (error) {
    if (error instanceof PrayerError) return failure(error.message);
    return failure("Could not save this prayer. Please try again.");
  }
}

export async function makeUpDebtAction(id: string): Promise<MutationResult> {
  await requireOwnerAction();
  try {
    await makeUpDebt(id);
    revalidateWorkspace();
    return mutationSuccess("Debt made up.");
  } catch (error) {
    if (error instanceof PrayerError) return failure(error.message);
    return failure("Could not save this change. Please try again.");
  }
}
