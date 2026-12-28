"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireActor } from "@/lib/auth/require-actor";
import { todayInTz } from "@/lib/dates";
import { toActionResult } from "@/lib/errors";
import { getCreationDefaults } from "@/modules/settings";
import { attachToTask, createTask, quickTaskOptions, type QuickTaskOptions } from "@/modules/tasks";

// Shapes the panel (a component, which never imports modules) is written against.

export type QuickTaskInput = { title: string; projectId: string; assigneeIds: string[]; dueDate: string; priority: string; file?: File };
export type QuickTaskResult = { ok: true; warning?: string } | { ok: false; error: string; fieldErrors?: Record<string, string[]> };

/** Loaded when the panel opens, so the page shell stays cheap for everyone who never opens it. */
export async function loadQuickTaskOptions(): Promise<{ ok: true; options: QuickTaskOptions & { defaultPriority: string } } | { ok: false; error: string }> {
  const actor = await requireActor();
  const r = await toActionResult(async () => ({ ...(await quickTaskOptions(actor)), defaultPriority: (await getCreationDefaults(actor.companyId)).taskPriority }));
  return r.ok ? { ok: true, options: r.data } : { ok: false, error: r.error.message };
}

export async function createQuickTaskAction(input: QuickTaskInput): Promise<QuickTaskResult> {
  const actor = await requireActor();
  const priority = z.enum(["Low", "Medium", "High", "Critical"]).catch("Medium").parse(input.priority);
  // A task cannot be due in the past. The project is optional: no project means an individual task.
  const missing: Record<string, string[]> = {};
  if (!input.title.trim()) missing.title = ["Enter a task title."];
  if (!input.assigneeIds?.length) missing.assigneeIds = ["Choose who this task is assigned to."];
  if (input.dueDate && input.dueDate < todayInTz(actor.timezone)) missing.dueDate = ["The due date cannot be in the past."];
  const first = Object.values(missing)[0]?.[0];
  if (first) return { ok: false, error: first, fieldErrors: missing };
  const r = await toActionResult(() =>
    createTask(actor, {
      title: input.title,
      priority,
      projectId: input.projectId || null,
      dueDate: input.dueDate || null,
      assigneeIds: input.assigneeIds,
    }),
  );
  if (!r.ok) return { ok: false, error: r.error.message, fieldErrors: r.error.fieldErrors };
  revalidatePath("/tasks");
  revalidatePath("/my-tasks");
  revalidatePath("/dashboard");
  const file = input.file;
  if (file instanceof File && file.size) {
    const bytes = Buffer.from(await file.arrayBuffer());
    const upload = await toActionResult(() => attachToTask(actor, r.data.id, { name: file.name, mime: file.type, bytes }));
    if (!upload.ok) {
      const warning = "Task created, but the document could not be attached. " + upload.error.message;
      return { ok: true, warning };
    }
  }
  return { ok: true };
}
