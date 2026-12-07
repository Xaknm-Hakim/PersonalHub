"use server";

import { randomUUID } from "node:crypto";
import { requireOwnerAction } from "@/lib/auth/web-session";
import { ValidationError, dateOnly } from "@/lib/domain/dates";
import { revalidateWorkspace } from "@/lib/revalidation";
import { workbenchEnabled } from "@/lib/workbench";
import { createTask } from "@/features/tasks/service";
import {
  buildCaptureInput,
  captureLanding,
  captureLandingMessage,
  type CaptureLanding
} from "@/features/tasks/capture";
import { prisma } from "@/lib/prisma";
import { closedProjectStatuses } from "@/lib/domain/status";

export type GlobalCaptureResult =
  | {
      ok: true;
      resultId: string;
      title: string;
      message: string;
      landing: CaptureLanding;
    }
  | { ok: false; message: string; fields: Record<string, string> };

const text = (form: FormData, name: string) => String(form.get(name) ?? "");

/**
 * Global capture. The same createTask validation as every other task form
 * (title required, real dates, start not after deadline, known project); the
 * form only chooses which fields to send. Undated tasks reach the Inbox
 * through the existing semantics, nothing is assigned here. A refused
 * submission writes nothing.
 */
export async function globalCaptureAction(
  form: FormData
): Promise<GlobalCaptureResult> {
  await requireOwnerAction();
  if (!workbenchEnabled())
    return { ok: false, message: "Capture is not available.", fields: {} };
  try {
    const input = buildCaptureInput({
      title: text(form, "title"),
      startDate: text(form, "startDate"),
      dueDate: text(form, "dueDate"),
      priority: text(form, "priority"),
      projectId: text(form, "projectId")
    });
    const task = await createTask(input);
    revalidateWorkspace();
    const landing = captureLanding({
      startDate: dateOnly(task.startDate),
      dueDate: dateOnly(task.dueDate)
    });
    return {
      ok: true,
      resultId: randomUUID(),
      title: task.title,
      message: captureLandingMessage[landing],
      landing
    };
  } catch (error) {
    if (error instanceof ValidationError)
      return { ok: false, message: error.message, fields: error.fields };
    return {
      ok: false,
      message: "Could not save this task. Your entries are kept. Try again.",
      fields: {}
    };
  }
}

export type CaptureProject = { id: string; title: string };

/**
 * Projects offered by the capture form: open projects, newest activity first,
 * at most 100, plus the suggested one even when it is closed.
 */
export async function captureProjectsAction(
  ensureId?: string
): Promise<CaptureProject[]> {
  await requireOwnerAction();
  if (!workbenchEnabled()) return [];
  const rows = await prisma.project.findMany({
    where: { status: { notIn: [...closedProjectStatuses] } },
    select: { id: true, title: true },
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    take: 100
  });
  if (ensureId && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$/.test(ensureId)) {
    if (!rows.some((row) => row.id === ensureId)) {
      const extra = await prisma.project.findUnique({
        where: { id: ensureId },
        select: { id: true, title: true }
      });
      if (extra) rows.unshift(extra);
    }
  }
  return rows;
}
