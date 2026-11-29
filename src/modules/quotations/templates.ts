import "server-only";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { db, withTransaction, type Tx } from "@/db";
import { quotationTemplates, quotationTemplateVersions } from "@/db/schema";
import type { Actor } from "@/lib/auth/actor";
import { DomainError } from "@/lib/errors";
import { requirePermission } from "@/lib/permissions";
import { audit } from "@/modules/audit";
import { DEFAULT_TEMPLATE_CSS, DEFAULT_TEMPLATE_HTML } from "./html";
import { createTemplateSchema, updateTemplateSchema, type CreateTemplateInput, type UpdateTemplateInput } from "./schemas";

export type TemplateVersionDTO = {
  id: string;
  templateId: string;
  versionNumber: number;
  htmlContent: string;
  cssContent: string;
  headerHtml: string;
  footerHtml: string;
  createdAt: Date;
};

export type TemplateDTO = {
  id: string;
  name: string;
  serviceFamily: string | null;
  description: string | null;
  status: string;
  archived: boolean;
  currentVersion: TemplateVersionDTO | null;
};

export async function listTemplates(actor: Actor, includeArchived = false): Promise<TemplateDTO[]> {
  if (!actor.permissions.has("quotation.view") && !actor.permissions.has("quotation.manage_templates") && !actor.permissions.has("quotation.create")) {
    throw new DomainError("FORBIDDEN", "You do not have access to quotation templates.");
  }
  const rows = await db
    .select()
    .from(quotationTemplates)
    .where(and(eq(quotationTemplates.companyId, actor.companyId), includeArchived ? undefined : isNull(quotationTemplates.archivedAt)))
    .orderBy(asc(quotationTemplates.name));

  const versionIds = rows.map((r) => r.currentVersionId).filter((v): v is string => !!v);
  const versions =
    versionIds.length > 0
      ? await db
          .select()
          .from(quotationTemplateVersions)
          .where(and(eq(quotationTemplateVersions.companyId, actor.companyId), inArray(quotationTemplateVersions.id, versionIds)))
      : [];
  const vMap = new Map(versions.map((v) => [v.id, v]));

  return rows.map((t) => {
    const v = t.currentVersionId ? vMap.get(t.currentVersionId) : undefined;
    return {
      id: t.id,
      name: t.name,
      serviceFamily: t.serviceFamily,
      description: t.description,
      status: t.status,
      archived: t.archivedAt !== null,
      currentVersion: v
        ? {
            id: v.id,
            templateId: v.templateId,
            versionNumber: v.versionNumber,
            htmlContent: v.htmlContent,
            cssContent: v.cssContent,
            headerHtml: v.headerHtml,
            footerHtml: v.footerHtml,
            createdAt: v.createdAt,
          }
        : null,
    };
  });
}

export async function getTemplate(actor: Actor, id: string): Promise<{ template: TemplateDTO; versions: TemplateVersionDTO[] }> {
  if (!actor.permissions.has("quotation.view") && !actor.permissions.has("quotation.manage_templates") && !actor.permissions.has("quotation.create")) {
    throw new DomainError("FORBIDDEN", "You do not have access to quotation templates.");
  }
  const [tpl] = await db
    .select()
    .from(quotationTemplates)
    .where(and(eq(quotationTemplates.id, id), eq(quotationTemplates.companyId, actor.companyId)))
    .limit(1);
  if (!tpl) throw new DomainError("NOT_FOUND", "Template not found");

  const versions = await db
    .select()
    .from(quotationTemplateVersions)
    .where(and(eq(quotationTemplateVersions.templateId, id), eq(quotationTemplateVersions.companyId, actor.companyId)))
    .orderBy(desc(quotationTemplateVersions.versionNumber));

  const current = versions.find((v) => v.id === tpl.currentVersionId) ?? versions[0] ?? null;
  return {
    template: {
      id: tpl.id,
      name: tpl.name,
      serviceFamily: tpl.serviceFamily,
      description: tpl.description,
      status: tpl.status,
      archived: tpl.archivedAt !== null,
      currentVersion: current,
    },
    versions,
  };
}

export async function createTemplate(actor: Actor, input: CreateTemplateInput): Promise<TemplateDTO> {
  requirePermission(actor, "quotation.manage_templates");
  const data = createTemplateSchema.parse(input);
  const id = await withTransaction(async (tx) => {
    const [tpl] = await tx
      .insert(quotationTemplates)
      .values({
        companyId: actor.companyId,
        name: data.name,
        serviceFamily: data.serviceFamily,
        description: data.description,
      })
      .returning();

    const [ver] = await tx
      .insert(quotationTemplateVersions)
      .values({
        companyId: actor.companyId,
        templateId: tpl.id,
        versionNumber: 1,
        htmlContent: data.htmlContent,
        cssContent: data.cssContent,
        headerHtml: data.headerHtml,
        footerHtml: data.footerHtml,
        createdBy: actor.userId,
      })
      .returning();

    await tx
      .update(quotationTemplates)
      .set({ currentVersionId: ver.id })
      .where(eq(quotationTemplates.id, tpl.id));

    await audit.record(tx, { actor, entity: "quotation_template", entityId: tpl.id, action: "quotation_template.created", after: { tpl, versionNumber: 1 } });
    return tpl.id;
  });
  return (await getTemplate(actor, id)).template;
}

export async function updateTemplate(actor: Actor, id: string, input: UpdateTemplateInput): Promise<TemplateDTO> {
  requirePermission(actor, "quotation.manage_templates");
  const data = updateTemplateSchema.parse(input);
  await withTransaction(async (tx) => {
    const [tpl] = await tx
      .select()
      .from(quotationTemplates)
      .where(and(eq(quotationTemplates.id, id), eq(quotationTemplates.companyId, actor.companyId)))
      .limit(1);
    if (!tpl) throw new DomainError("NOT_FOUND", "Template not found");

    const [latest] = await tx
      .select()
      .from(quotationTemplateVersions)
      .where(and(eq(quotationTemplateVersions.templateId, id), eq(quotationTemplateVersions.companyId, actor.companyId)))
      .orderBy(desc(quotationTemplateVersions.versionNumber))
      .limit(1);

    const contentChanged =
      data.htmlContent !== undefined ||
      data.cssContent !== undefined ||
      data.headerHtml !== undefined ||
      data.footerHtml !== undefined;

    let newVersionId = tpl.currentVersionId;
    if (contentChanged) {
      const nextNum = (latest?.versionNumber ?? 0) + 1;
      const [ver] = await tx
        .insert(quotationTemplateVersions)
        .values({
          companyId: actor.companyId,
          templateId: id,
          versionNumber: nextNum,
          htmlContent: data.htmlContent ?? latest?.htmlContent ?? DEFAULT_TEMPLATE_HTML,
          cssContent: data.cssContent ?? latest?.cssContent ?? DEFAULT_TEMPLATE_CSS,
          headerHtml: data.headerHtml ?? latest?.headerHtml ?? "",
          footerHtml: data.footerHtml ?? latest?.footerHtml ?? "",
          createdBy: actor.userId,
        })
        .returning();
      newVersionId = ver.id;
    }

    const patch: Record<string, unknown> = { currentVersionId: newVersionId };
    if (data.name !== undefined) patch.name = data.name;
    if (data.serviceFamily !== undefined) patch.serviceFamily = data.serviceFamily;
    if (data.description !== undefined) patch.description = data.description;
    if (data.status !== undefined) {
      patch.status = data.status;
      patch.archivedAt = data.status === "Archived" ? new Date() : null;
    }

    await tx
      .update(quotationTemplates)
      .set(patch)
      .where(and(eq(quotationTemplates.id, id), eq(quotationTemplates.companyId, actor.companyId)));

    await audit.record(tx, { actor, entity: "quotation_template", entityId: id, action: "quotation_template.updated", before: tpl, after: patch });
  });
  return (await getTemplate(actor, id)).template;
}

/** Ensures a default quotation template version exists for a company when none is chosen. */
export async function ensureDefaultTemplateVersion(tx: Tx, companyId: string, createdBy: string | null) {
  const [existing] = await tx
    .select()
    .from(quotationTemplateVersions)
    .where(eq(quotationTemplateVersions.companyId, companyId))
    .orderBy(asc(quotationTemplateVersions.createdAt))
    .limit(1);
  if (existing) return existing;

  const [tpl] = await tx
    .insert(quotationTemplates)
    .values({
      companyId,
      name: "Automora Standard Proposal",
      serviceFamily: "General",
      description: "Default reusable HTML quotation template.",
    })
    .returning();
  const [ver] = await tx
    .insert(quotationTemplateVersions)
    .values({
      companyId,
      templateId: tpl.id,
      versionNumber: 1,
      htmlContent: DEFAULT_TEMPLATE_HTML,
      cssContent: DEFAULT_TEMPLATE_CSS,
      headerHtml: "",
      footerHtml: "",
      createdBy,
    })
    .returning();
  await tx.update(quotationTemplates).set({ currentVersionId: ver.id }).where(eq(quotationTemplates.id, tpl.id));
  return ver;
}
