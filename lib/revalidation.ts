import { revalidatePath } from "next/cache";

/**
 * Refreshes every server-rendered workspace after a mutation, so the dashboard,
 * module lists, calendar and timeline agree with the change. Per-module paths
 * such as "/tasks" are not enough once several views show the same task.
 */
export function revalidateWorkspace() {
  revalidatePath("/", "layout");
}
