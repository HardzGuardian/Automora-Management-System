"use server";

import { revalidatePath } from "next/cache";
import { requireActor } from "@/lib/auth/require-actor";
import { flashed } from "@/lib/flash";
import { postCalendarUpdate } from "@/modules/tasks";
import type { CollabState } from "../tasks/collab-actions";

const str = (v: FormDataEntryValue | null) => (typeof v === "string" ? v : "");

export async function postCustomCalendarUpdateAction(_prev: CollabState, fd: FormData): Promise<CollabState> {
  const actor = await requireActor();
  const body = str(fd.get("body")).trim();
  const fileEntry = fd.get("file");
  const file =
    fileEntry instanceof File && fileEntry.size > 0
      ? { name: fileEntry.name, mime: fileEntry.type, bytes: Buffer.from(await fileEntry.arrayBuffer()) }
      : undefined;
  const r = await flashed(() => postCalendarUpdate(actor, { body, file }), "Custom update posted.");
  if (!r.ok) return { error: r.error.message };
  revalidatePath("/calendar");
  return { ok: true };
}
