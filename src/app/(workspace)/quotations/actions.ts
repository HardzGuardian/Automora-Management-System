"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireActor } from "@/lib/auth/require-actor";
import { toActionResult } from "@/lib/errors";
import { flashed } from "@/lib/flash";
import {
  archiveService,
  approveQuotation,
  cancelQuotation,
  convertQuotationToProject,
  createQuotationDraft,
  createQuotationRevision,
  createService,
  createServiceCategory,
  createTemplate,
  getOrCreatePublicLink,
  markQuotationSent,
  prepareInvoiceFromQuotation,
  restoreService,
  revokePublicLink,
  sendQuotationEmail,
  sendQuotationWhatsApp,
  submitQuotationForApproval,
  updateQuotationDraft,
  updateService,
  updateServiceCategory,
  updateTemplate,
  type CreateQuotationInput,
} from "@/modules/quotations";

const str = (v: FormDataEntryValue | null) => (typeof v === "string" ? v : "");

export type ActionState = { error?: string; saved?: boolean; message?: string; publicUrl?: string };

export async function createCategoryAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  const r = await toActionResult(() =>
    createServiceCategory(actor, {
      name: str(fd.get("name")),
      sortOrder: Number(str(fd.get("sortOrder")) || "0"),
    }),
  );
  if (!r.ok) return { error: r.error.message };
  revalidatePath("/quotations/services");
  return { saved: true, message: "Category created." };
}

export async function updateCategoryFormAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  const id = str(fd.get("id"));
  const archived = fd.get("archived");
  await flashed(() =>
    updateServiceCategory(actor, id, {
      ...(fd.has("name") ? { name: str(fd.get("name")) } : {}),
      ...(fd.has("sortOrder") ? { sortOrder: Number(str(fd.get("sortOrder")) || "0") } : {}),
      ...(archived !== null ? { archived: archived === "1" } : {}),
    }),
  );
  revalidatePath("/quotations/services");
}

export async function toggleTemplateArchiveAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  const id = str(fd.get("id"));
  const restore = str(fd.get("restore")) === "1";
  await flashed(() => updateTemplate(actor, id, { status: restore ? "Active" : "Archived" }));
  revalidatePath("/quotations/templates");
  revalidatePath(`/quotations/templates/${id}`);
}

export async function createServiceAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  const r = await toActionResult(() =>
    createService(actor, {
      categoryId: str(fd.get("categoryId")) || null,
      serviceCode: str(fd.get("serviceCode")) || null,
      name: str(fd.get("name")),
      shortDescription: str(fd.get("shortDescription")) || null,
      fullDescription: str(fd.get("fullDescription")) || null,
      pricingType: (str(fd.get("pricingType")) || "fixed") as "fixed",
      defaultPrice: str(fd.get("defaultPrice")) || "0",
      currency: str(fd.get("currency")) || "INR",
      defaultDiscountType: (str(fd.get("defaultDiscountType")) || "none") as "none",
      defaultDiscountValue: str(fd.get("defaultDiscountValue")) || "0",
      defaultTaxRate: str(fd.get("defaultTaxRate")) || "0",
      defaultDuration: str(fd.get("defaultDuration")) || null,
      scopeSummary: str(fd.get("scopeSummary")) || null,
      deliverables: str(fd.get("deliverables")) || null,
      inclusions: str(fd.get("inclusions")) || null,
      exclusions: str(fd.get("exclusions")) || null,
      commercialTerms: str(fd.get("commercialTerms")) || null,
      templateId: str(fd.get("templateId")) || null,
    }),
  );
  if (!r.ok) return { error: r.error.message };
  revalidatePath("/quotations/services");
  return { saved: true, message: "Service added to catalogue." };
}

export async function updateServiceAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  const id = z.string().uuid().parse(fd.get("id"));
  const r = await toActionResult(() =>
    updateService(actor, id, {
      categoryId: str(fd.get("categoryId")) || null,
      name: str(fd.get("name")),
      shortDescription: str(fd.get("shortDescription")) || null,
      fullDescription: str(fd.get("fullDescription")) || null,
      pricingType: (str(fd.get("pricingType")) || "fixed") as "fixed",
      defaultPrice: str(fd.get("defaultPrice")) || "0",
      currency: str(fd.get("currency")) || "INR",
      defaultDiscountType: (str(fd.get("defaultDiscountType")) || "none") as "none",
      defaultDiscountValue: str(fd.get("defaultDiscountValue")) || "0",
      defaultTaxRate: str(fd.get("defaultTaxRate")) || "0",
      defaultDuration: str(fd.get("defaultDuration")) || null,
      scopeSummary: str(fd.get("scopeSummary")) || null,
      deliverables: str(fd.get("deliverables")) || null,
      inclusions: str(fd.get("inclusions")) || null,
      exclusions: str(fd.get("exclusions")) || null,
      commercialTerms: str(fd.get("commercialTerms")) || null,
      templateId: str(fd.get("templateId")) || null,
    }),
  );
  if (!r.ok) return { error: r.error.message };
  revalidatePath("/quotations/services");
  return { saved: true, message: "Service updated." };
}

export async function toggleServiceArchiveAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  const id = z.string().uuid().parse(fd.get("id"));
  const restore = fd.get("restore") === "1";
  await flashed(() => (restore ? restoreService(actor, id) : archiveService(actor, id)), restore ? "Service restored." : "Service archived.");
  revalidatePath("/quotations/services");
}

export async function createTemplateAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  const r = await toActionResult(() =>
    createTemplate(actor, {
      name: str(fd.get("name")),
      serviceFamily: str(fd.get("serviceFamily")) || null,
      description: str(fd.get("description")) || null,
      htmlContent: str(fd.get("htmlContent")),
      cssContent: str(fd.get("cssContent")),
      headerHtml: str(fd.get("headerHtml")),
      footerHtml: str(fd.get("footerHtml")),
    }),
  );
  if (!r.ok) return { error: r.error.message };
  revalidatePath("/quotations/templates");
  redirect(`/quotations/templates/${r.data.id}`);
}

export async function updateTemplateAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  const id = z.string().uuid().parse(fd.get("id"));
  const r = await toActionResult(() =>
    updateTemplate(actor, id, {
      name: str(fd.get("name")),
      serviceFamily: str(fd.get("serviceFamily")) || null,
      description: str(fd.get("description")) || null,
      htmlContent: str(fd.get("htmlContent")),
      cssContent: str(fd.get("cssContent")),
      headerHtml: str(fd.get("headerHtml")),
      footerHtml: str(fd.get("footerHtml")),
    }),
  );
  if (!r.ok) return { error: r.error.message };
  revalidatePath(`/quotations/templates/${id}`);
  revalidatePath("/quotations/templates");
  return { saved: true, message: "New template version saved." };
}

export async function saveQuotationAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  const quotationId = str(fd.get("quotationId")) || null;
  let payload: CreateQuotationInput;
  try {
    payload = JSON.parse(str(fd.get("payload"))) as CreateQuotationInput;
  } catch {
    return { error: "Invalid quotation form data." };
  }

  const r = await toActionResult(() =>
    quotationId ? updateQuotationDraft(actor, quotationId, payload) : createQuotationDraft(actor, payload),
  );
  if (!r.ok) return { error: r.error.message };
  revalidatePath("/quotations");
  revalidatePath(`/quotations/${r.data.id}`);
  redirect(`/quotations/${r.data.id}`);
}

export async function submitApprovalAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  const id = z.string().uuid().parse(fd.get("id"));
  await flashed(() => submitQuotationForApproval(actor, id), "Submitted for approval.");
  revalidatePath(`/quotations/${id}`);
  revalidatePath("/quotations");
}

export async function approveQuotationAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  const id = z.string().uuid().parse(fd.get("id"));
  await flashed(() => approveQuotation(actor, id), "Quotation approved.");
  revalidatePath(`/quotations/${id}`);
  revalidatePath("/quotations");
}

export async function createRevisionAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  const id = z.string().uuid().parse(fd.get("id"));
  await flashed(() => createQuotationRevision(actor, id), "New draft revision created.");
  revalidatePath(`/quotations/${id}`);
  revalidatePath("/quotations");
  redirect(`/quotations/${id}/edit`);
}

export async function cancelQuotationAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  const id = z.string().uuid().parse(fd.get("id"));
  const reason = str(fd.get("reason")) || "Cancelled by authorized user";
  await flashed(() => cancelQuotation(actor, id, reason), "Quotation cancelled.");
  revalidatePath(`/quotations/${id}`);
  revalidatePath("/quotations");
}

export async function sendEmailAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  const id = z.string().uuid().parse(fd.get("id"));
  const r = await toActionResult(() =>
    sendQuotationEmail(actor, id, {
      to: str(fd.get("to")),
      subject: str(fd.get("subject")),
      message: str(fd.get("message")),
      retriedFromId: str(fd.get("retriedFromId")) || undefined,
    }),
  );
  if (!r.ok) return { error: r.error.message };
  revalidatePath(`/quotations/${id}`);
  if (r.data.status === "failed") {
    return { error: `Email failed: ${r.data.errorMessage}`, publicUrl: r.data.publicUrl };
  }
  return { saved: true, message: "Quotation email sent.", publicUrl: r.data.publicUrl };
}

export async function sendWhatsAppAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  const id = z.string().uuid().parse(fd.get("id"));
  const r = await toActionResult(() =>
    sendQuotationWhatsApp(actor, id, {
      to: str(fd.get("to")),
      message: str(fd.get("message")),
      templateName: str(fd.get("templateName")) || null,
      retriedFromId: str(fd.get("retriedFromId")) || undefined,
    }),
  );
  if (!r.ok) return { error: r.error.message };
  revalidatePath(`/quotations/${id}`);
  if (r.data.status === "failed") {
    return { error: `WhatsApp send failed: ${r.data.errorMessage}`, publicUrl: r.data.publicUrl };
  }
  return { saved: true, message: "Quotation sent on WhatsApp.", publicUrl: r.data.publicUrl };
}

export async function issueLinkAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  const id = z.string().uuid().parse(fd.get("id"));
  const r = await toActionResult(() => getOrCreatePublicLink(actor, id));
  if (!r.ok) return { error: r.error.message };
  revalidatePath(`/quotations/${id}`);
  return { saved: true, publicUrl: r.data.url, message: "Client link ready." };
}

export async function revokeLinkAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  const id = z.string().uuid().parse(fd.get("id"));
  await flashed(() => revokePublicLink(actor, id), "Client link revoked.");
  revalidatePath(`/quotations/${id}`);
}

export async function markSentAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  const id = z.string().uuid().parse(fd.get("id"));
  await flashed(() => markQuotationSent(actor, id), "Quotation marked as sent.");
  revalidatePath(`/quotations/${id}`);
  revalidatePath("/quotations");
}

export async function convertToProjectAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  const id = z.string().uuid().parse(fd.get("id"));
  const milestoneLines = str(fd.get("milestones"))
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((name) => ({ name }));

  const r = await toActionResult(() =>
    convertQuotationToProject(actor, id, {
      name: str(fd.get("name")),
      ownerEmployeeId: str(fd.get("ownerEmployeeId")),
      startDate: str(fd.get("startDate")) || null,
      dueDate: str(fd.get("dueDate")) || null,
      teamIds: fd.getAll("teamIds").map(String).filter(Boolean),
      milestones: milestoneLines,
      idempotencyKey: str(fd.get("idempotencyKey")) || undefined,
    }),
  );
  if (!r.ok) return { error: r.error.message };
  revalidatePath(`/quotations/${id}`);
  revalidatePath("/projects");
  redirect(`/projects/${r.data.projectId}`);
}

export async function prepareInvoiceAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireActor();
  const id = z.string().uuid().parse(fd.get("id"));
  const mode = (str(fd.get("mode")) || "full") as "full" | "advance";
  const advancePercent = Number(str(fd.get("advancePercent")) || "50");
  const r = await toActionResult(() =>
    prepareInvoiceFromQuotation(actor, id, {
      mode,
      advancePercent: mode === "advance" ? advancePercent : undefined,
      dueDate: str(fd.get("dueDate")) || undefined,
    }),
  );
  if (!r.ok) return { error: r.error.message };
  revalidatePath(`/quotations/${id}`);
  revalidatePath("/finance");
  redirect(`/invoices/${r.data.invoiceId}`);
}
