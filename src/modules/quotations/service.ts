import "server-only";
import { and, asc, count, desc, eq, gte, ilike, inArray, isNull, lte, or, type SQL } from "drizzle-orm";
import { db, withTransaction, type Tx } from "@/db";
import {
  clients,
  companies,
  employees,
  projects,
  quotationCommunications,
  quotationDecisions,
  quotationItems,
  quotationOptions,
  quotationProjectLinks,
  quotations,
  quotationTemplates,
  quotationTemplateVersions,
  quotationVersions,
  services,
  user,
} from "@/db/schema";
import type { Actor } from "@/lib/auth/actor";
import { loadNumberingConfig, nextSequence } from "@/lib/codes";
import { addDays, todayInTz } from "@/lib/dates";
import { DomainError } from "@/lib/errors";
import { can, clientScope, requirePermission } from "@/lib/permissions";
import { audit } from "@/modules/audit";
import { assertAssignable } from "@/modules/employees";
import { getQuotationDefaults } from "@/modules/settings";
import { renderQuotationDocument, type QuotationRenderData } from "./html";
import { calcQuotationOption, type DiscountType, type TaxMode } from "./pricing";
import {
  createQuotationSchema,
  listQuotationsSchema,
  updateQuotationSchema,
  type CreateQuotationInput,
  type UpdateQuotationInput,
} from "./schemas";
import { ensureDefaultTemplateVersion } from "./templates";

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

export type QuotationItemDTO = {
  id: string;
  serviceId: string | null;
  title: string;
  description: string;
  scopeSnapshot: string;
  deliverablesSnapshot: string;
  quantity: string;
  unitPrice: string;
  costPrice: string | null;
  discountType: DiscountType;
  discountValue: string;
  taxRate: string;
  subtotal: string;
  discountAmount: string;
  taxAmount: string;
  lineTotal: string;
};

export type QuotationOptionDTO = {
  id: string;
  title: string;
  description: string;
  scopeOfWork: string;
  deliverables: string;
  inclusions: string;
  exclusions: string;
  deliveryTimeline: string;
  paymentTerms: string;
  isRecommended: boolean;
  position: number;
  subtotal: string;
  discountTotal: string;
  taxTotal: string;
  adjustmentTotal: string;
  grandTotal: string;
  items: QuotationItemDTO[];
};

export type QuotationVersionDTO = {
  id: string;
  versionNumber: number;
  templateVersionId: string | null;
  proposalOverview: string;
  notes: string;
  internalNotes: string;
  paymentTerms: string;
  termsAndConditions: string;
  exclusions: string;
  renderedHtml: string;
  pdfFileId: string | null;
  approvedBy: string | null;
  approvedAt: Date | null;
  sentAt: Date | null;
  createdAt: Date;
  options: QuotationOptionDTO[];
};

export type QuotationListRow = {
  id: string;
  quotationNumber: string;
  title: string;
  clientId: string;
  clientName: string;
  ownerEmployeeId: string;
  ownerName: string;
  status: string;
  currency: string;
  issueDate: string;
  validUntil: string;
  displayAmount: string;
  selectedOptionTitle: string | null;
  versionNumber: number;
  createdAt: Date;
};

export type QuotationDetailDTO = {
  id: string;
  quotationNumber: string;
  title: string;
  status: string;
  currency: string;
  issueDate: string;
  validUntil: string;
  taxMode: TaxMode;
  selectedOptionId: string | null;
  hasActivePublicLink: boolean;
  publicLinkExpiresAt: Date | null;
  cancelReason: string | null;
  cancelledAt: Date | null;
  client: {
    id: string;
    name: string;
    contactPerson: string | null;
    email: string | null;
    phone: string | null;
    address: string | null;
  };
  owner: { id: string; fullName: string };
  currentVersion: QuotationVersionDTO;
  versions: Array<{
    id: string;
    versionNumber: number;
    createdAt: Date;
    sentAt: Date | null;
    approvedAt: Date | null;
    pdfFileId: string | null;
  }>;
  communications: Array<{
    id: string;
    versionNumber: number;
    channel: string;
    recipient: string;
    subjectOrTemplate: string;
    status: string;
    providerMessageId: string | null;
    errorMessage: string | null;
    sentAt: Date;
  }>;
  decisions: Array<{
    id: string;
    versionNumber: number;
    decision: string;
    selectedOptionId: string | null;
    selectedOptionTitle: string | null;
    comment: string | null;
    actorType: string;
    decidedAt: Date;
  }>;
  projectLink: {
    projectId: string;
    projectCode: string;
    projectName: string;
    invoiceId: string | null;
    convertedAt: Date;
  } | null;
};

async function nextQuotationNumber(tx: Tx, companyId: string, issueDate: string): Promise<string> {
  const year = issueDate.slice(0, 4);
  const seq = await nextSequence(tx, companyId, "QUO");
  const cfg = await loadNumberingConfig(tx, companyId, "QUO");
  return `${cfg.prefix}-${year}-${String(seq).padStart(cfg.padding, "0")}`;
}

async function resolveOwnerEmployee(tx: Tx, actor: Actor, requestedOwnerId?: string): Promise<string> {
  const ownerId = requestedOwnerId ?? actor.employeeId;
  if (ownerId) {
    await assertAssignable(tx, actor.companyId, ownerId);
    return ownerId;
  }
  const [firstActive] = await tx
    .select({ id: employees.id })
    .from(employees)
    .where(and(eq(employees.companyId, actor.companyId), eq(employees.employmentStatus, "Active"), isNull(employees.archivedAt)))
    .orderBy(asc(employees.createdAt))
    .limit(1);
  if (!firstActive) throw new DomainError("VALIDATION", "Select an active employee as the quotation owner.");
  return firstActive.id;
}

async function resolveTemplateVersion(tx: Tx, companyId: string, templateId: string | null, userId: string) {
  if (templateId) {
    const [tpl] = await tx
      .select()
      .from(quotationTemplates)
      .where(and(eq(quotationTemplates.id, templateId), eq(quotationTemplates.companyId, companyId)))
      .limit(1);
    if (!tpl) throw new DomainError("NOT_FOUND", "Quotation template not found");
    if (tpl.currentVersionId) {
      const [ver] = await tx
        .select()
        .from(quotationTemplateVersions)
        .where(and(eq(quotationTemplateVersions.id, tpl.currentVersionId), eq(quotationTemplateVersions.companyId, companyId)))
        .limit(1);
      if (ver) return ver;
    }
  }
  return ensureDefaultTemplateVersion(tx, companyId, userId);
}

async function insertVersionOptionsAndRender(
  tx: Tx,
  params: {
    companyId: string;
    quotationId: string;
    quotationNumber: string;
    versionId: string;
    versionNumber: number;
    title: string;
    issueDate: string;
    validUntil: string;
    currency: string;
    taxMode: TaxMode;
    proposalOverview: string;
    paymentTerms: string;
    termsAndConditions: string;
    exclusions: string;
    notes: string;
    companySnap: { legalName: string; displayName: string; email: string | null; phone: string | null; address: string | null };
    clientSnap: { name: string; contactPerson: string | null; email: string | null; phone: string | null; address: string | null };
    templateVersion: { htmlContent: string; cssContent: string; headerHtml: string; footerHtml: string };
    options: CreateQuotationInput["options"];
  },
): Promise<void> {
  // Verify referenced services belong to the company.
  const serviceIds = [
    ...new Set(params.options.flatMap((o) => o.items.map((i) => i.serviceId).filter((s): s is string => !!s))),
  ];
  if (serviceIds.length > 0) {
    const valid = await tx
      .select({ id: services.id })
      .from(services)
      .where(and(eq(services.companyId, params.companyId), inArray(services.id, serviceIds)));
    const validSet = new Set(valid.map((v) => v.id));
    for (const sid of serviceIds) {
      if (!validSet.has(sid)) throw new DomainError("NOT_FOUND", "Referenced service not found");
    }
  }

  const renderOptions: QuotationRenderData["options"] = [];

  for (let optIdx = 0; optIdx < params.options.length; optIdx++) {
    const opt = params.options[optIdx];
    let calc;
    try {
      calc = calcQuotationOption(
        opt.items.map((item) => ({
          quantity: item.quantity ?? "1",
          unitPrice: item.unitPrice,
          discountType: (item.discountType ?? "none") as DiscountType,
          discountValue: item.discountValue ?? "0",
          taxRate: item.taxRate ?? "0",
        })),
        opt.adjustmentTotal ?? "0",
        params.taxMode,
      );
    } catch (err) {
      throw new DomainError("VALIDATION", err instanceof Error ? err.message : "Invalid option pricing");
    }

    const [optRow] = await tx
      .insert(quotationOptions)
      .values({
        companyId: params.companyId,
        quotationVersionId: params.versionId,
        title: opt.title,
        description: opt.description ?? "",
        scopeOfWork: opt.scopeOfWork ?? "",
        deliverables: opt.deliverables ?? "",
        inclusions: opt.inclusions ?? "",
        exclusions: opt.exclusions ?? "",
        deliveryTimeline: opt.deliveryTimeline ?? "",
        paymentTerms: opt.paymentTerms ?? "",
        isRecommended: opt.isRecommended ?? false,
        position: optIdx,
        subtotal: calc.subtotal,
        discountTotal: calc.discountTotal,
        taxTotal: calc.taxTotal,
        adjustmentTotal: calc.adjustmentTotal,
        grandTotal: calc.grandTotal,
      })
      .returning();

    const itemRows: QuotationRenderData["options"][number]["items"] = [];
    for (let itemIdx = 0; itemIdx < opt.items.length; itemIdx++) {
      const item = opt.items[itemIdx];
      const line = calc.lines[itemIdx];
      await tx.insert(quotationItems).values({
        companyId: params.companyId,
        quotationVersionId: params.versionId,
        optionId: optRow.id,
        serviceId: item.serviceId ?? null,
        title: item.title,
        description: item.description ?? "",
        scopeSnapshot: item.scopeSnapshot ?? "",
        deliverablesSnapshot: item.deliverablesSnapshot ?? "",
        quantity: line.quantity,
        unitPrice: item.unitPrice,
        costPrice: item.costPrice ?? null,
        discountType: line.discountType,
        discountValue: line.discountValue,
        taxRate: line.taxRate,
        subtotal: line.subtotal,
        discountAmount: line.discountAmount,
        taxAmount: line.taxAmount,
        lineTotal: line.lineTotal,
        position: itemIdx,
      });
      itemRows.push({
        title: item.title,
        description: item.description ?? "",
        quantity: line.quantity,
        unitPrice: item.unitPrice,
        discountType: line.discountType,
        discountValue: line.discountValue,
        discountAmount: line.discountAmount,
        taxRate: line.taxRate,
        taxAmount: line.taxAmount,
        lineTotal: line.lineTotal,
      });
    }

    renderOptions.push({
      id: optRow.id,
      title: optRow.title,
      description: optRow.description,
      scopeOfWork: optRow.scopeOfWork,
      deliverables: optRow.deliverables,
      inclusions: optRow.inclusions,
      exclusions: optRow.exclusions,
      deliveryTimeline: optRow.deliveryTimeline,
      paymentTerms: optRow.paymentTerms,
      isRecommended: optRow.isRecommended,
      subtotal: optRow.subtotal,
      discountTotal: optRow.discountTotal,
      taxTotal: optRow.taxTotal,
      adjustmentTotal: optRow.adjustmentTotal,
      grandTotal: optRow.grandTotal,
      items: itemRows,
    });
  }

  const renderedHtml = renderQuotationDocument(params.templateVersion, {
    quotationNumber: params.quotationNumber,
    versionNumber: params.versionNumber,
    title: params.title,
    issueDate: params.issueDate,
    validUntil: params.validUntil,
    currency: params.currency,
    taxMode: params.taxMode,
    company: params.companySnap,
    client: params.clientSnap,
    proposalOverview: params.proposalOverview,
    paymentTerms: params.paymentTerms,
    termsAndConditions: params.termsAndConditions,
    exclusions: params.exclusions,
    notes: params.notes,
    options: renderOptions,
  });

  await tx
    .update(quotationVersions)
    .set({ renderedHtml })
    .where(eq(quotationVersions.id, params.versionId));
}

export async function createQuotationDraft(actor: Actor, input: CreateQuotationInput): Promise<QuotationDetailDTO> {
  requirePermission(actor, "quotation.create");
  const data = createQuotationSchema.parse(input);
  const defaults = await getQuotationDefaults(actor.companyId);

  const quotationId = await withTransaction(async (tx) => {
    const [company] = await tx.select().from(companies).where(eq(companies.id, actor.companyId)).limit(1);
    if (!company) throw new DomainError("NOT_FOUND", "Company not found");

    const [client] = await tx
      .select()
      .from(clients)
      .where(and(eq(clients.id, data.clientId), clientScope(actor)))
      .limit(1);
    if (!client) throw new DomainError("NOT_FOUND", "Client not found");
    if (client.archivedAt) throw new DomainError("VALIDATION", "This client is archived");

    const ownerEmployeeId = await resolveOwnerEmployee(tx, actor, data.ownerEmployeeId);
    const issueDate = data.issueDate ?? todayInTz(company.timezone);
    const validUntil = data.validUntil ?? addDays(issueDate, defaults.defaultValidDays);
    if (validUntil < issueDate) throw new DomainError("VALIDATION", "Valid until date cannot be before issue date.");

    const currency = data.currency ?? company.currency;
    const quotationNumber = await nextQuotationNumber(tx, actor.companyId, issueDate);
    const tplVersion = await resolveTemplateVersion(tx, actor.companyId, data.templateId ?? null, actor.userId);

    const companySnap = {
      legalName: company.legalName,
      displayName: company.displayName,
      email: company.email,
      phone: company.phone,
      address: company.address,
    };
    const clientSnap = {
      name: client.name,
      contactPerson: client.contactPerson,
      email: client.email,
      phone: client.phone,
      address: client.address,
    };

    const [quo] = await tx
      .insert(quotations)
      .values({
        companyId: actor.companyId,
        quotationNumber,
        title: data.title,
        clientId: client.id,
        ownerEmployeeId,
        status: "draft",
        currency,
        issueDate,
        validUntil,
        taxMode: data.taxMode,
        createdBy: actor.userId,
        updatedBy: actor.userId,
      })
      .returning();

    const [ver] = await tx
      .insert(quotationVersions)
      .values({
        companyId: actor.companyId,
        quotationId: quo.id,
        versionNumber: 1,
        templateVersionId: tplVersion.id,
        companySnapshotJson: companySnap,
        clientSnapshotJson: clientSnap,
        proposalOverview: data.proposalOverview,
        notes: data.notes,
        internalNotes: data.internalNotes,
        paymentTerms: data.paymentTerms,
        termsAndConditions: data.termsAndConditions,
        exclusions: data.exclusions,
        createdBy: actor.userId,
      })
      .returning();

    await tx.update(quotations).set({ currentVersionId: ver.id }).where(eq(quotations.id, quo.id));

    await insertVersionOptionsAndRender(tx, {
      companyId: actor.companyId,
      quotationId: quo.id,
      quotationNumber,
      versionId: ver.id,
      versionNumber: 1,
      title: data.title,
      issueDate,
      validUntil,
      currency,
      taxMode: data.taxMode,
      proposalOverview: data.proposalOverview,
      paymentTerms: data.paymentTerms,
      termsAndConditions: data.termsAndConditions,
      exclusions: data.exclusions,
      notes: data.notes,
      companySnap,
      clientSnap,
      templateVersion: tplVersion,
      options: data.options,
    });

    await audit.record(tx, {
      actor,
      entity: "quotation",
      entityId: quo.id,
      action: "quotation.created",
      after: { quotationNumber, title: data.title, clientId: client.id, versionNumber: 1 },
    });

    return quo.id;
  });

  return getQuotationDetail(actor, quotationId);
}

export async function updateQuotationDraft(actor: Actor, id: string, input: UpdateQuotationInput): Promise<QuotationDetailDTO> {
  requirePermission(actor, "quotation.edit_draft");
  const data = updateQuotationSchema.parse(input);

  await withTransaction(async (tx) => {
    const [quo] = await tx
      .select()
      .from(quotations)
      .where(and(eq(quotations.id, id), eq(quotations.companyId, actor.companyId)))
      .limit(1)
      .for("update");
    if (!quo) throw new DomainError("NOT_FOUND", "Quotation not found");
    if (quo.status !== "draft") {
      throw new DomainError("CONFLICT", "Only draft quotations can be edited directly. Create a new revision instead.");
    }
    if (!quo.currentVersionId) throw new DomainError("CONFLICT", "Quotation version missing");

    const [company] = await tx.select().from(companies).where(eq(companies.id, actor.companyId)).limit(1);
    const [client] = await tx
      .select()
      .from(clients)
      .where(and(eq(clients.id, data.clientId), clientScope(actor)))
      .limit(1);
    if (!company || !client) throw new DomainError("NOT_FOUND", "Client or company not found");
    if (client.archivedAt) throw new DomainError("VALIDATION", "This client is archived");

    const ownerEmployeeId = await resolveOwnerEmployee(tx, actor, data.ownerEmployeeId ?? quo.ownerEmployeeId);
    const issueDate = data.issueDate ?? quo.issueDate;
    const validUntil = data.validUntil ?? quo.validUntil;
    if (validUntil < issueDate) throw new DomainError("VALIDATION", "Valid until date cannot be before issue date.");
    const currency = data.currency ?? quo.currency;

    const [curVer] = await tx
      .select()
      .from(quotationVersions)
      .where(eq(quotationVersions.id, quo.currentVersionId))
      .limit(1);
    if (!curVer) throw new DomainError("NOT_FOUND", "Quotation version not found");

    const tplVersion = data.templateId
      ? await resolveTemplateVersion(tx, actor.companyId, data.templateId, actor.userId)
      : curVer.templateVersionId
        ? (await tx.select().from(quotationTemplateVersions).where(eq(quotationTemplateVersions.id, curVer.templateVersionId)).limit(1))[0] ??
          (await ensureDefaultTemplateVersion(tx, actor.companyId, actor.userId))
        : await ensureDefaultTemplateVersion(tx, actor.companyId, actor.userId);

    const companySnap = {
      legalName: company.legalName,
      displayName: company.displayName,
      email: company.email,
      phone: company.phone,
      address: company.address,
    };
    const clientSnap = {
      name: client.name,
      contactPerson: client.contactPerson,
      email: client.email,
      phone: client.phone,
      address: client.address,
    };

    // Editing a draft invalidates any previous approval so it must be re-approved if required.
    await tx
      .update(quotations)
      .set({
        title: data.title,
        clientId: client.id,
        ownerEmployeeId,
        currency,
        issueDate,
        validUntil,
        taxMode: data.taxMode,
        updatedBy: actor.userId,
      })
      .where(eq(quotations.id, quo.id));

    await tx
      .update(quotationVersions)
      .set({
        templateVersionId: tplVersion.id,
        companySnapshotJson: companySnap,
        clientSnapshotJson: clientSnap,
        proposalOverview: data.proposalOverview,
        notes: data.notes,
        internalNotes: data.internalNotes,
        paymentTerms: data.paymentTerms,
        termsAndConditions: data.termsAndConditions,
        exclusions: data.exclusions,
        approvedBy: null,
        approvedAt: null,
        pdfFileId: null,
      })
      .where(eq(quotationVersions.id, curVer.id));

    await tx.delete(quotationItems).where(eq(quotationItems.quotationVersionId, curVer.id));
    await tx.delete(quotationOptions).where(eq(quotationOptions.quotationVersionId, curVer.id));

    await insertVersionOptionsAndRender(tx, {
      companyId: actor.companyId,
      quotationId: quo.id,
      quotationNumber: quo.quotationNumber,
      versionId: curVer.id,
      versionNumber: curVer.versionNumber,
      title: data.title,
      issueDate,
      validUntil,
      currency,
      taxMode: data.taxMode,
      proposalOverview: data.proposalOverview,
      paymentTerms: data.paymentTerms,
      termsAndConditions: data.termsAndConditions,
      exclusions: data.exclusions,
      notes: data.notes,
      companySnap,
      clientSnap,
      templateVersion: tplVersion,
      options: data.options,
    });

    await audit.record(tx, {
      actor,
      entity: "quotation",
      entityId: quo.id,
      action: "quotation.updated",
      after: { versionNumber: curVer.versionNumber, title: data.title },
    });
  });

  return getQuotationDetail(actor, id);
}

/**
 * Creates a new draft version of a sent/viewed/accepted/rejected/expired quotation without
 * mutating any historical version, PDF, or communication record.
 */
export async function createQuotationRevision(actor: Actor, id: string): Promise<QuotationDetailDTO> {
  requirePermission(actor, "quotation.edit_draft");

  await withTransaction(async (tx) => {
    const [quo] = await tx
      .select()
      .from(quotations)
      .where(and(eq(quotations.id, id), eq(quotations.companyId, actor.companyId)))
      .limit(1)
      .for("update");
    if (!quo) throw new DomainError("NOT_FOUND", "Quotation not found");
    if (quo.status === "converted" || quo.status === "cancelled") {
      throw new DomainError("CONFLICT", `Cannot create a revision for a ${quo.status} quotation.`);
    }
    if (quo.status === "draft") {
      throw new DomainError("CONFLICT", "This quotation is already an editable draft.");
    }
    if (!quo.currentVersionId) throw new DomainError("CONFLICT", "Quotation version missing");

    const [prevVer] = await tx
      .select()
      .from(quotationVersions)
      .where(eq(quotationVersions.id, quo.currentVersionId))
      .limit(1);
    if (!prevVer) throw new DomainError("NOT_FOUND", "Current quotation version not found");

    const prevOptions = await tx
      .select()
      .from(quotationOptions)
      .where(eq(quotationOptions.quotationVersionId, prevVer.id))
      .orderBy(asc(quotationOptions.position));
    const prevItems = await tx
      .select()
      .from(quotationItems)
      .where(eq(quotationItems.quotationVersionId, prevVer.id))
      .orderBy(asc(quotationItems.position));

    const nextVerNum = prevVer.versionNumber + 1;
    const [newVer] = await tx
      .insert(quotationVersions)
      .values({
        companyId: actor.companyId,
        quotationId: quo.id,
        versionNumber: nextVerNum,
        templateVersionId: prevVer.templateVersionId,
        clientSnapshotJson: prevVer.clientSnapshotJson,
        companySnapshotJson: prevVer.companySnapshotJson,
        proposalOverview: prevVer.proposalOverview,
        notes: prevVer.notes,
        internalNotes: prevVer.internalNotes,
        paymentTerms: prevVer.paymentTerms,
        termsAndConditions: prevVer.termsAndConditions,
        exclusions: prevVer.exclusions,
        createdBy: actor.userId,
      })
      .returning();

    const tplVer = prevVer.templateVersionId
      ? (await tx.select().from(quotationTemplateVersions).where(eq(quotationTemplateVersions.id, prevVer.templateVersionId)).limit(1))[0] ??
        (await ensureDefaultTemplateVersion(tx, actor.companyId, actor.userId))
      : await ensureDefaultTemplateVersion(tx, actor.companyId, actor.userId);

    const optionsInput: CreateQuotationInput["options"] = prevOptions.map((o) => ({
      title: o.title,
      description: o.description,
      scopeOfWork: o.scopeOfWork,
      deliverables: o.deliverables,
      inclusions: o.inclusions,
      exclusions: o.exclusions,
      deliveryTimeline: o.deliveryTimeline,
      paymentTerms: o.paymentTerms,
      isRecommended: o.isRecommended,
      adjustmentTotal: o.adjustmentTotal,
      items: prevItems
        .filter((i) => i.optionId === o.id)
        .map((i) => ({
          serviceId: i.serviceId,
          title: i.title,
          description: i.description,
          scopeSnapshot: i.scopeSnapshot,
          deliverablesSnapshot: i.deliverablesSnapshot,
          quantity: i.quantity,
          unitPrice: i.unitPrice,
          costPrice: i.costPrice,
          discountType: i.discountType as DiscountType,
          discountValue: i.discountValue,
          taxRate: i.taxRate,
        })),
    }));

    await insertVersionOptionsAndRender(tx, {
      companyId: actor.companyId,
      quotationId: quo.id,
      quotationNumber: quo.quotationNumber,
      versionId: newVer.id,
      versionNumber: nextVerNum,
      title: quo.title,
      issueDate: quo.issueDate,
      validUntil: quo.validUntil,
      currency: quo.currency,
      taxMode: quo.taxMode as TaxMode,
      proposalOverview: prevVer.proposalOverview,
      paymentTerms: prevVer.paymentTerms,
      termsAndConditions: prevVer.termsAndConditions,
      exclusions: prevVer.exclusions,
      notes: prevVer.notes,
      companySnap: prevVer.companySnapshotJson as QuotationRenderData["company"],
      clientSnap: prevVer.clientSnapshotJson as QuotationRenderData["client"],
      templateVersion: tplVer,
      options: optionsInput,
    });

    await tx
      .update(quotations)
      .set({
        status: "draft",
        currentVersionId: newVer.id,
        selectedOptionId: null,
        publicTokenRevokedAt: new Date(),
        updatedBy: actor.userId,
      })
      .where(eq(quotations.id, quo.id));

    await audit.record(tx, {
      actor,
      entity: "quotation",
      entityId: quo.id,
      action: "quotation.revision_created",
      before: { versionNumber: prevVer.versionNumber, status: quo.status },
      after: { versionNumber: nextVerNum, status: "draft" },
    });
  });

  return getQuotationDetail(actor, id);
}

export async function submitQuotationForApproval(actor: Actor, id: string): Promise<QuotationDetailDTO> {
  requirePermission(actor, "quotation.edit_draft");
  await withTransaction(async (tx) => {
    const [quo] = await tx
      .select()
      .from(quotations)
      .where(and(eq(quotations.id, id), eq(quotations.companyId, actor.companyId)))
      .limit(1)
      .for("update");
    if (!quo) throw new DomainError("NOT_FOUND", "Quotation not found");
    if (quo.status !== "draft") throw new DomainError("CONFLICT", "Only draft quotations can be submitted for approval.");

    await tx
      .update(quotations)
      .set({ status: "pending_approval", updatedBy: actor.userId })
      .where(eq(quotations.id, id));
    await audit.record(tx, { actor, entity: "quotation", entityId: id, action: "quotation.submitted_for_approval" });
  });
  return getQuotationDetail(actor, id);
}

export async function approveQuotation(actor: Actor, id: string): Promise<QuotationDetailDTO> {
  requirePermission(actor, "quotation.approve");
  await withTransaction(async (tx) => {
    const [quo] = await tx
      .select()
      .from(quotations)
      .where(and(eq(quotations.id, id), eq(quotations.companyId, actor.companyId)))
      .limit(1)
      .for("update");
    if (!quo) throw new DomainError("NOT_FOUND", "Quotation not found");
    if (quo.status !== "draft" && quo.status !== "pending_approval") {
      throw new DomainError("CONFLICT", "Only draft or pending-approval quotations can be approved.");
    }
    if (!quo.currentVersionId) throw new DomainError("CONFLICT", "Quotation version missing");

    await tx
      .update(quotationVersions)
      .set({ approvedBy: actor.userId, approvedAt: new Date() })
      .where(eq(quotationVersions.id, quo.currentVersionId));
    await tx
      .update(quotations)
      .set({ status: "draft", updatedBy: actor.userId })
      .where(eq(quotations.id, id));
    await audit.record(tx, { actor, entity: "quotation", entityId: id, action: "quotation.approved" });
  });
  return getQuotationDetail(actor, id);
}

/** Transitions a draft quotation to `sent` after issuing/sharing a secure client link manually. */
export async function markQuotationSent(actor: Actor, id: string): Promise<QuotationDetailDTO> {
  requirePermission(actor, "quotation.send");
  const defaults = await getQuotationDefaults(actor.companyId);
  await withTransaction(async (tx) => {
    const [quo] = await tx
      .select()
      .from(quotations)
      .where(and(eq(quotations.id, id), eq(quotations.companyId, actor.companyId)))
      .limit(1)
      .for("update");
    if (!quo) throw new DomainError("NOT_FOUND", "Quotation not found");
    if (quo.status !== "draft" && quo.status !== "pending_approval") {
      throw new DomainError("CONFLICT", "Only draft quotations can be marked as sent.");
    }
    if (!quo.currentVersionId) throw new DomainError("CONFLICT", "Quotation version missing");
    const [ver] = await tx
      .select()
      .from(quotationVersions)
      .where(eq(quotationVersions.id, quo.currentVersionId))
      .limit(1);
    if (!ver) throw new DomainError("NOT_FOUND", "Quotation version not found");
    if ((defaults.requireApproval || quo.status === "pending_approval") && !ver.approvedAt) {
      throw new DomainError("CONFLICT", "This quotation requires internal approval before sending.");
    }

    await tx
      .update(quotations)
      .set({ status: "sent", updatedBy: actor.userId })
      .where(eq(quotations.id, id));
    if (!ver.sentAt) {
      await tx.update(quotationVersions).set({ sentAt: new Date() }).where(eq(quotationVersions.id, ver.id));
    }
    await audit.record(tx, { actor, entity: "quotation", entityId: id, action: "quotation.marked_sent" });
  });
  return getQuotationDetail(actor, id);
}

export async function cancelQuotation(actor: Actor, id: string, reason: string): Promise<QuotationDetailDTO> {
  requirePermission(actor, "quotation.cancel");
  const trimmed = reason.trim();
  if (!trimmed) throw new DomainError("VALIDATION", "Provide a cancellation reason.");

  await withTransaction(async (tx) => {
    const [quo] = await tx
      .select()
      .from(quotations)
      .where(and(eq(quotations.id, id), eq(quotations.companyId, actor.companyId)))
      .limit(1)
      .for("update");
    if (!quo) throw new DomainError("NOT_FOUND", "Quotation not found");
    if (quo.status === "converted") throw new DomainError("CONFLICT", "Converted quotations cannot be cancelled.");
    if (quo.status === "cancelled") throw new DomainError("CONFLICT", "Quotation is already cancelled.");

    await tx
      .update(quotations)
      .set({
        status: "cancelled",
        cancelReason: trimmed,
        cancelledAt: new Date(),
        publicTokenRevokedAt: new Date(),
        updatedBy: actor.userId,
      })
      .where(eq(quotations.id, id));

    await audit.record(tx, {
      actor,
      entity: "quotation",
      entityId: id,
      action: "quotation.cancelled",
      before: { status: quo.status },
      after: { status: "cancelled", reason: trimmed },
    });
  });

  return getQuotationDetail(actor, id);
}

export async function listQuotations(
  actor: Actor,
  input: Partial<Record<string, unknown>> = {},
): Promise<{ rows: QuotationListRow[]; total: number }> {
  requirePermission(actor, "quotation.view");
  const f = listQuotationsSchema.parse(input);
  const conds: SQL[] = [eq(quotations.companyId, actor.companyId), isNull(quotations.archivedAt)];
  if (f.status) conds.push(eq(quotations.status, f.status));
  if (f.clientId) conds.push(eq(quotations.clientId, f.clientId));
  if (f.ownerEmployeeId) conds.push(eq(quotations.ownerEmployeeId, f.ownerEmployeeId));
  if (f.fromDate) conds.push(gte(quotations.issueDate, f.fromDate));
  if (f.toDate) conds.push(lte(quotations.issueDate, f.toDate));
  if (f.search) {
    const p = `%${escapeLike(f.search)}%`;
    conds.push(or(ilike(quotations.quotationNumber, p), ilike(quotations.title, p), ilike(clients.name, p))!);
  }

  const where = and(...conds);
  const [rows, [{ total }]] = await Promise.all([
    db
      .select({
        q: quotations,
        clientName: clients.name,
        ownerName: employees.fullName,
        versionNumber: quotationVersions.versionNumber,
      })
      .from(quotations)
      .innerJoin(clients, and(eq(clients.id, quotations.clientId), eq(clients.companyId, quotations.companyId)))
      .innerJoin(employees, and(eq(employees.id, quotations.ownerEmployeeId), eq(employees.companyId, quotations.companyId)))
      .leftJoin(quotationVersions, eq(quotationVersions.id, quotations.currentVersionId))
      .where(where)
      .orderBy(desc(quotations.createdAt), desc(quotations.id))
      .limit(f.pageSize)
      .offset((f.page - 1) * f.pageSize),
    db
      .select({ total: count() })
      .from(quotations)
      .innerJoin(clients, and(eq(clients.id, quotations.clientId), eq(clients.companyId, quotations.companyId)))
      .where(where),
  ]);

  const versionIds = rows.map((r) => r.q.currentVersionId).filter((v): v is string => !!v);
  const opts =
    versionIds.length > 0
      ? await db
          .select()
          .from(quotationOptions)
          .where(and(eq(quotationOptions.companyId, actor.companyId), inArray(quotationOptions.quotationVersionId, versionIds)))
          .orderBy(asc(quotationOptions.position))
      : [];

  return {
    rows: rows.map(({ q, clientName, ownerName, versionNumber }) => {
      const verOpts = opts.filter((o) => o.quotationVersionId === q.currentVersionId);
      const selected = q.selectedOptionId ? verOpts.find((o) => o.id === q.selectedOptionId) : undefined;
      const primary = selected ?? verOpts.find((o) => o.isRecommended) ?? verOpts[0];
      return {
        id: q.id,
        quotationNumber: q.quotationNumber,
        title: q.title,
        clientId: q.clientId,
        clientName,
        ownerEmployeeId: q.ownerEmployeeId,
        ownerName,
        status: q.status,
        currency: q.currency,
        issueDate: q.issueDate,
        validUntil: q.validUntil,
        displayAmount: primary?.grandTotal ?? "0.00",
        selectedOptionTitle: selected?.title ?? null,
        versionNumber: versionNumber ?? 1,
        createdAt: q.createdAt,
      };
    }),
    total,
  };
}

export async function getQuotationDetail(actor: Actor, id: string): Promise<QuotationDetailDTO> {
  requirePermission(actor, "quotation.view");
  const [row] = await db
    .select({
      q: quotations,
      client: clients,
      owner: employees,
    })
    .from(quotations)
    .innerJoin(clients, and(eq(clients.id, quotations.clientId), eq(clients.companyId, quotations.companyId)))
    .innerJoin(employees, and(eq(employees.id, quotations.ownerEmployeeId), eq(employees.companyId, quotations.companyId)))
    .where(and(eq(quotations.id, id), eq(quotations.companyId, actor.companyId)))
    .limit(1);
  if (!row) throw new DomainError("NOT_FOUND", "Quotation not found");

  const { q, client, owner } = row;
  const canSeeMargin = can(actor, "quotation.view_cost_or_margin");
  const canSeeComms = can(actor, "quotation.view_communications");

  const [versions, options, items, comms, decisions, projectLinkRows] = await Promise.all([
    db
      .select()
      .from(quotationVersions)
      .where(and(eq(quotationVersions.quotationId, id), eq(quotationVersions.companyId, actor.companyId)))
      .orderBy(desc(quotationVersions.versionNumber)),
    q.currentVersionId
      ? db
          .select()
          .from(quotationOptions)
          .where(and(eq(quotationOptions.quotationVersionId, q.currentVersionId), eq(quotationOptions.companyId, actor.companyId)))
          .orderBy(asc(quotationOptions.position))
      : Promise.resolve([]),
    q.currentVersionId
      ? db
          .select()
          .from(quotationItems)
          .where(and(eq(quotationItems.quotationVersionId, q.currentVersionId), eq(quotationItems.companyId, actor.companyId)))
          .orderBy(asc(quotationItems.position))
      : Promise.resolve([]),
    canSeeComms
      ? db
          .select({
            c: quotationCommunications,
            verNum: quotationVersions.versionNumber,
          })
          .from(quotationCommunications)
          .innerJoin(quotationVersions, eq(quotationVersions.id, quotationCommunications.quotationVersionId))
          .where(and(eq(quotationCommunications.quotationId, id), eq(quotationCommunications.companyId, actor.companyId)))
          .orderBy(desc(quotationCommunications.sentAt))
      : Promise.resolve([]),
    db
      .select({
        d: quotationDecisions,
        verNum: quotationVersions.versionNumber,
        optTitle: quotationOptions.title,
      })
      .from(quotationDecisions)
      .innerJoin(quotationVersions, eq(quotationVersions.id, quotationDecisions.quotationVersionId))
      .leftJoin(quotationOptions, eq(quotationOptions.id, quotationDecisions.selectedOptionId))
      .where(and(eq(quotationDecisions.quotationId, id), eq(quotationDecisions.companyId, actor.companyId)))
      .orderBy(desc(quotationDecisions.decidedAt)),
    db
      .select()
      .from(quotationProjectLinks)
      .where(and(eq(quotationProjectLinks.quotationId, id), eq(quotationProjectLinks.companyId, actor.companyId)))
      .limit(1),
  ]);

  const currentVer = versions.find((v) => v.id === q.currentVersionId) ?? versions[0];
  if (!currentVer) throw new DomainError("NOT_FOUND", "Quotation version not found");

  let projectLink: QuotationDetailDTO["projectLink"] = null;
  if (projectLinkRows[0]) {
    const link = projectLinkRows[0];
    const [proj] = await db
      .select({ id: projects.id, projectCode: projects.projectCode, name: projects.name })
      .from(projects)
      .where(eq(projects.id, link.projectId))
      .limit(1);
    if (proj) {
      projectLink = {
        projectId: proj.id,
        projectCode: proj.projectCode,
        projectName: proj.name,
        invoiceId: link.invoiceId,
        convertedAt: link.convertedAt,
      };
    }
  }

  // Silence unused import warning for user if needed in future expansions
  void user;

  return {
    id: q.id,
    quotationNumber: q.quotationNumber,
    title: q.title,
    status: q.status,
    currency: q.currency,
    issueDate: q.issueDate,
    validUntil: q.validUntil,
    taxMode: q.taxMode as TaxMode,
    selectedOptionId: q.selectedOptionId,
    hasActivePublicLink: Boolean(q.publicTokenHash && !q.publicTokenRevokedAt && (!q.publicTokenExpiresAt || q.publicTokenExpiresAt > new Date())),
    publicLinkExpiresAt: q.publicTokenExpiresAt,
    cancelReason: q.cancelReason,
    cancelledAt: q.cancelledAt,
    client: {
      id: client.id,
      name: client.name,
      contactPerson: client.contactPerson,
      email: client.email,
      phone: client.phone,
      address: client.address,
    },
    owner: { id: owner.id, fullName: owner.fullName },
    currentVersion: {
      id: currentVer.id,
      versionNumber: currentVer.versionNumber,
      templateVersionId: currentVer.templateVersionId,
      proposalOverview: currentVer.proposalOverview,
      notes: currentVer.notes,
      internalNotes: currentVer.internalNotes,
      paymentTerms: currentVer.paymentTerms,
      termsAndConditions: currentVer.termsAndConditions,
      exclusions: currentVer.exclusions,
      renderedHtml: currentVer.renderedHtml,
      pdfFileId: currentVer.pdfFileId,
      approvedBy: currentVer.approvedBy,
      approvedAt: currentVer.approvedAt,
      sentAt: currentVer.sentAt,
      createdAt: currentVer.createdAt,
      options: options.map((o) => ({
        id: o.id,
        title: o.title,
        description: o.description,
        scopeOfWork: o.scopeOfWork,
        deliverables: o.deliverables,
        inclusions: o.inclusions,
        exclusions: o.exclusions,
        deliveryTimeline: o.deliveryTimeline,
        paymentTerms: o.paymentTerms,
        isRecommended: o.isRecommended,
        position: o.position,
        subtotal: o.subtotal,
        discountTotal: o.discountTotal,
        taxTotal: o.taxTotal,
        adjustmentTotal: o.adjustmentTotal,
        grandTotal: o.grandTotal,
        items: items
          .filter((i) => i.optionId === o.id)
          .map((i) => ({
            id: i.id,
            serviceId: i.serviceId,
            title: i.title,
            description: i.description,
            scopeSnapshot: i.scopeSnapshot,
            deliverablesSnapshot: i.deliverablesSnapshot,
            quantity: i.quantity,
            unitPrice: i.unitPrice,
            costPrice: canSeeMargin ? i.costPrice : null,
            discountType: i.discountType as DiscountType,
            discountValue: i.discountValue,
            taxRate: i.taxRate,
            subtotal: i.subtotal,
            discountAmount: i.discountAmount,
            taxAmount: i.taxAmount,
            lineTotal: i.lineTotal,
          })),
      })),
    },
    versions: versions.map((v) => ({
      id: v.id,
      versionNumber: v.versionNumber,
      createdAt: v.createdAt,
      sentAt: v.sentAt,
      approvedAt: v.approvedAt,
      pdfFileId: v.pdfFileId,
    })),
    communications: comms.map(({ c, verNum }) => ({
      id: c.id,
      versionNumber: verNum,
      channel: c.channel,
      recipient: c.recipient,
      subjectOrTemplate: c.subjectOrTemplate,
      status: c.status,
      providerMessageId: c.providerMessageId,
      errorMessage: c.errorMessage,
      sentAt: c.sentAt,
    })),
    decisions: decisions.map(({ d, verNum, optTitle }) => ({
      id: d.id,
      versionNumber: verNum,
      decision: d.decision,
      selectedOptionId: d.selectedOptionId,
      selectedOptionTitle: optTitle,
      comment: d.comment,
      actorType: d.actorType,
      decidedAt: d.decidedAt,
    })),
    projectLink,
  };
}

export async function findQuotationForProject(
  actor: Actor,
  projectId: string,
): Promise<{ quotationId: string; quotationNumber: string; title: string } | null> {
  if (!can(actor, "quotation.view")) return null;
  const [row] = await db
    .select({
      quotationId: quotations.id,
      quotationNumber: quotations.quotationNumber,
      title: quotations.title,
    })
    .from(quotationProjectLinks)
    .innerJoin(quotations, eq(quotations.id, quotationProjectLinks.quotationId))
    .where(and(eq(quotationProjectLinks.projectId, projectId), eq(quotationProjectLinks.companyId, actor.companyId)))
    .limit(1);
  return row ?? null;
}
