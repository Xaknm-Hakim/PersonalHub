"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ValidationError } from "@/lib/domain/dates";
import { mutationSuccess, type MutationResult } from "@/lib/mutations";
import { submittedValues, type SubmittedValues } from "@/lib/form-values";
import { safeInspectorReturn } from "@/lib/workbench-inspector";
import { requireOwnerAction } from "@/lib/auth/web-session";
import {
  createNote,
  deleteNote,
  type NoteInput,
  updateNote
} from "@/features/notes/service";
export type NoteFormState = {
  ok?: boolean;
  message?: string;
  fields?: Record<string, string>;
  resultId?: string;
  /** The submitted values, returned on failure so the form keeps the draft. */
  values?: SubmittedValues;
};
const v = (f: FormData, n: string) => String(f.get(n) ?? "");
const values = (f: FormData) =>
  ({
    title: v(f, "title"),
    body: v(f, "body"),
    linkedTaskId: v(f, "linkedTaskId") || null,
    linkedAssignmentId: v(f, "linkedAssignmentId") || null,
    projectId: v(f, "projectId") || null,
    tagIds: f.getAll("tagIds").map(String)
  }) as NoteInput;

const fail = (e: unknown, form: FormData): NoteFormState =>
  e instanceof ValidationError
    ? { message: e.message, fields: e.fields, values: submittedValues(form) }
    : {
        message: "Could not save this note. Please try again.",
        values: submittedValues(form)
      };
export async function createNoteAction(
  _: NoteFormState,
  f: FormData
): Promise<NoteFormState> {
  await requireOwnerAction();
  try {
    await createNote(values(f));
    revalidatePath("/notes");
    return mutationSuccess("Note created.");
  } catch (e) {
    return fail(e, f);
  }
}
export async function updateNoteAction(
  _: NoteFormState,
  f: FormData
): Promise<NoteFormState> {
  await requireOwnerAction();
  try {
    if (!(await updateNote(v(f, "id"), values(f))))
      return { message: "This note no longer exists." };
    revalidatePath("/notes");
    return mutationSuccess("Note saved.");
  } catch (e) {
    return fail(e, f);
  }
}
export async function deleteNoteAction(f: FormData): Promise<MutationResult> {
  await requireOwnerAction();
  try {
    if (!(await deleteNote(v(f, "id"))))
      return { ok: false, message: "This note no longer exists." };
    revalidatePath("/notes");
    return mutationSuccess();
  } catch {
    return {
      ok: false,
      message: "Could not delete this note. Please try again."
    };
  }
}

/**
 * Deletes from the Workbench inspector. On success the server redirects back to
 * the list the inspector was opened from, so the removed item's ?edit= never
 * re-renders. Deletion is permanent and confirmed in the browser first.
 */
export async function deleteNoteFromInspectorAction(
  form: FormData
): Promise<MutationResult> {
  const result = await deleteNoteAction(form);
  if (!result.ok) return result;
  redirect(safeInspectorReturn(String(form.get("returnTo") ?? ""), "/notes"));
}
