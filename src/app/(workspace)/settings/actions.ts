"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireActor } from "@/lib/auth/require-actor";
import { toActionResult } from "@/lib/errors";
import { ALL_PERMISSION_KEYS, type PermissionKey } from "@/lib/permissions";
import { createRole, deleteRole, setRolePermissions, updateRole } from "@/modules/auth";
import { updateCompanyProfile, updateNumbering, updatePreferences } from "@/modules/settings";
import { flashed } from "@/lib/flash";

export type SettingsState = { error?: string; fieldErrors?: Record<string, string[]>; saved?: boolean };
const str = (v: FormDataEntryValue | null) => (typeof v === "string" ? v : "");

export async function saveCompanyAction(_prev: SettingsState, fd: FormData): Promise<SettingsState> {
  const actor = await requireActor();
  const r = await toActionResult(() =>
    updateCompanyProfile(actor, {
      legalName: str(fd.get("legalName")),
      displayName: str(fd.get("displayName")),
      email: str(fd.get("email")),
      phone: str(fd.get("phone")),
      address: str(fd.get("address")),
      currency: str(fd.get("currency")),
      timezone: str(fd.get("timezone")),
    }),
  );
  if (!r.ok) return { error: r.error.message, fieldErrors: r.error.fieldErrors };
  revalidatePath("/", "layout");
  return { saved: true };
}

export async function savePreferencesAction(_prev: SettingsState, fd: FormData): Promise<SettingsState> {
  const actor = await requireActor();
  const days = Number(str(fd.get("invoices.defaultDueDays")));
  const quoDays = Number(str(fd.get("quotations.defaultValidDays")) || "14");
  const r = await toActionResult(() =>
    updatePreferences(actor, {
      "tasks.defaultPriority": str(fd.get("tasks.defaultPriority")),
      "invoices.defaultDueDays": days,
      "finance.requireSecondConfirmer": fd.get("finance.requireSecondConfirmer") === "on",
      "quotations.defaultValidDays": quoDays,
      "quotations.requireApproval": fd.get("quotations.requireApproval") === "on",
    }),
  );
  if (!r.ok) return { error: r.error.message };
  revalidatePath("/settings/preferences");
  return { saved: true };
}

export async function saveNumberingAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  await flashed(
    () => updateNumbering(actor, str(fd.get("kind")), { prefix: str(fd.get("prefix")), padding: Number(str(fd.get("padding"))) }),
    "Numbering saved. It applies to new records only.",
  );
  revalidatePath("/settings/numbering");
}

export async function savePermissionsAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  const roleId = z.string().uuid().parse(fd.get("roleId"));
  const known = new Set<string>(ALL_PERMISSION_KEYS);
  const keys = fd.getAll("permissions").map(String).filter((k) => known.has(k)) as PermissionKey[];
  await flashed(() => setRolePermissions(actor, roleId, keys));
  revalidatePath("/settings/roles");
}

export async function createRoleAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  await flashed(() => createRole(actor, { name: str(fd.get("name")), description: str(fd.get("description")) || undefined }));
  revalidatePath("/settings/roles");
}

export async function updateRoleAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  const roleId = z.string().uuid().parse(fd.get("roleId"));
  await flashed(() => updateRole(actor, roleId, { name: str(fd.get("name")), description: str(fd.get("description")) || undefined }));
  revalidatePath("/settings/roles");
}

export async function deleteRoleAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  const roleId = z.string().uuid().parse(fd.get("roleId"));
  await flashed(() => deleteRole(actor, roleId));
  revalidatePath("/settings/roles");
}
