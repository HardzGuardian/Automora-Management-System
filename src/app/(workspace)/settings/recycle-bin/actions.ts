"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireActor } from "@/lib/auth/require-actor";
import { flashed } from "@/lib/flash";
import { restoreRecycleItem } from "@/modules/recycle-bin";

const kind = z.enum(["employee", "client", "project", "task", "team", "department", "task_comment", "task_document", "project_document", "client_note"]);

export async function restoreRecycleItemAction(formData: FormData): Promise<void> {
  const actor = await requireActor();
  const type = kind.parse(formData.get("type"));
  const id = z.string().uuid().parse(formData.get("id"));
  await flashed(() => restoreRecycleItem(actor, type, id), "Item restored.");
  revalidatePath("/settings/recycle-bin");
  revalidatePath(type === "employee" ? "/employees" : type === "department" || type === "team" ? "/teams" : type.startsWith("task") ? "/tasks" : type.startsWith("project") ? "/projects" : "/clients");
}
