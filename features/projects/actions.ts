"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ValidationError } from "@/lib/domain/dates";
import { mutationSuccess, type MutationResult } from "@/lib/mutations";
import { submittedValues, type SubmittedValues } from "@/lib/form-values";
import { safeInspectorReturn } from "@/lib/workbench-inspector";
import { requireOwnerAction } from "@/lib/auth/web-session";
import {
  createProject,
  deleteProject,
  type ProjectInput,
  updateProject
} from "@/features/projects/service";
export type ProjectFormState = {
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
    description: v(f, "description") || null,
    status: v(f, "status") || "planned",
    type: v(f, "type") || "other",
    priority: v(f, "priority") || "medium",
    startDate: v(f, "startDate"),
    targetDate: v(f, "targetDate"),
    completedAt: v(f, "completedAt"),
    repositoryUrl: v(f, "repositoryUrl") || null,
    localPath: v(f, "localPath") || null,
    liveUrl: v(f, "liveUrl") || null,
    techStack: v(f, "techStack") || null,
    objective: v(f, "objective") || null,
    currentProgress: v(f, "currentProgress") || null,
    nextAction: v(f, "nextAction") || null,
    lessonsLearned: v(f, "lessonsLearned") || null
  }) as ProjectInput;

const fail = (e: unknown, form: FormData): ProjectFormState =>
  e instanceof ValidationError
    ? { message: e.message, fields: e.fields, values: submittedValues(form) }
    : {
        message: "Could not save this project. Please try again.",
        values: submittedValues(form)
      };
export async function createProjectAction(
  _: ProjectFormState,
  f: FormData
): Promise<ProjectFormState> {
  await requireOwnerAction();
  try {
    await createProject(values(f));
    revalidatePath("/projects");
    return mutationSuccess("Project created.");
  } catch (e) {
    return fail(e, f);
  }
}
export async function updateProjectAction(
  _: ProjectFormState,
  f: FormData
): Promise<ProjectFormState> {
  await requireOwnerAction();
  try {
    if (!(await updateProject(v(f, "id"), values(f))))
      return { message: "This project no longer exists." };
    revalidatePath("/projects");
    return mutationSuccess("Project saved.");
  } catch (e) {
    return fail(e, f);
  }
}
export async function deleteProjectAction(
  f: FormData
): Promise<MutationResult> {
  await requireOwnerAction();
  try {
    if (!(await deleteProject(v(f, "id"))))
      return { ok: false, message: "This project no longer exists." };
    revalidatePath("/projects");
    return mutationSuccess();
  } catch {
    return {
      ok: false,
      message: "Could not delete this project. Please try again."
    };
  }
}

/**
 * Deletes from the Workbench inspector. On success the server redirects back to
 * the list the inspector was opened from, so the removed item's ?edit= never
 * re-renders. Deletion is permanent and confirmed in the browser first.
 */
export async function deleteProjectFromInspectorAction(
  form: FormData
): Promise<MutationResult> {
  const result = await deleteProjectAction(form);
  if (!result.ok) return result;
  redirect(
    safeInspectorReturn(String(form.get("returnTo") ?? ""), "/projects")
  );
}
