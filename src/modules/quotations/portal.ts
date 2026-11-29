import "server-only";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db, withTransaction } from "@/db";
import {
  companies,
  employees,
  permissions,
  quotationDecisions,
  quotationItems,
  quotationOptions,
  quotations,
  quotationTemplateVersions,
  quotationVersions,
  rolePermissions,
  userRoles,
} from "@/db/schema";
import type { Actor } from "@/lib/auth/actor";
import { todayInTz } from "@/lib/dates";
import { env } from "@/lib/env";
import { DomainError } from "@/lib/errors";
import { notify } from "@/lib/notify";
import { requirePermission } from "@/lib/permissions";
import { audit } from "@/modules/audit";
import { expireSingleIfPastValidity } from "./expiry";
import { renderQuotationDocument, type QuotationRenderData } from "./html";
import { findStoredFileById, loadStoredPdf, renderHtmlToPdfBuffer, storeQuotationPdf } from "./pdf";
import { publicDecisionSchema } from "./schemas";
import { decryptPublicToken, generatePublicToken, hashPublicToken } from "./tokens";
import { ensureDefaultTemplateVersion } from "./templates";

export type PublicQuotationView = {
  id: string;
  quotationNumber: string;
  versionNumber: number;
  title: string;
  status: string;
  currency: string;
  issueDate: string;
  validUntil: string;
  taxMode: "exclusive" | "inclusive";
  selectedOptionId: string | null;
  company: {
    displayName: string;
    legalName: string;
    email: string | null;
    phone: string | null;
    address: string | null;
  };
  client: {
    name: string;
    contactPerson: string | null;
  };
  proposalOverview: string;
  paymentTerms: string;
  termsAndConditions: string;
  exclusions: string;
  notes: string;
  canRespond: boolean;
  decisionSummary: {
    decision: string;
    selectedOptionTitle: string | null;
    comment: string | null;
    decidedAt: Date;
  } | null;
  options: Array<{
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
    subtotal: string;
    discountTotal: string;
    taxTotal: string;
    adjustmentTotal: string;
    grandTotal: string;
    items: Array<{
      id: string;
      title: string;
      description: string;
      quantity: string;
      unitPrice: string;
      discountAmount: string;
      taxRate: string;
      taxAmount: string;
      lineTotal: string;
    }>;
  }>;
};

async function loadQuotationByRawToken(rawToken: string) {
  if (!rawToken || rawToken.length < 20) {
    throw new DomainError("NOT_FOUND", "Quotation link is invalid.");
  }
  const tokenHash = hashPublicToken(rawToken);
  const [quo] = await db
    .select()
    .from(quotations)
    .where(eq(quotations.publicTokenHash, tokenHash))
    .limit(1);
  if (!quo || quo.publicTokenRevokedAt) {
    throw new DomainError("NOT_FOUND", "This quotation link is invalid or has been revoked.");
  }
  if (quo.publicTokenExpiresAt && quo.publicTokenExpiresAt <= new Date()) {
    throw new DomainError("FORBIDDEN", "This quotation link has expired.");
  }
  return quo;
}

export async function getPublicQuotationByToken(rawToken: string, markViewed = true): Promise<PublicQuotationView> {
  let quo = await loadQuotationByRawToken(rawToken);
  if (quo.status === "cancelled") {
    throw new DomainError("FORBIDDEN", "This quotation has been cancelled.");
  }

  // Expire if validUntil has passed in the company's timezone.
  const expiredNow = await expireSingleIfPastValidity(quo.companyId, quo.id);
  if (expiredNow) {
    quo = { ...quo, status: "expired" };
  }

  if (markViewed && quo.status === "sent") {
    const [updated] = await db
      .update(quotations)
      .set({ status: "viewed" })
      .where(and(eq(quotations.id, quo.id), eq(quotations.status, "sent")))
      .returning();
    if (updated) quo = updated;
  }

  if (!quo.currentVersionId) throw new DomainError("NOT_FOUND", "Quotation version not found.");
  const [ver] = await db
    .select()
    .from(quotationVersions)
    .where(eq(quotationVersions.id, quo.currentVersionId))
    .limit(1);
  if (!ver) throw new DomainError("NOT_FOUND", "Quotation version not found.");

  const [options, items, decisions] = await Promise.all([
    db
      .select()
      .from(quotationOptions)
      .where(eq(quotationOptions.quotationVersionId, ver.id))
      .orderBy(asc(quotationOptions.position)),
    db
      .select()
      .from(quotationItems)
      .where(eq(quotationItems.quotationVersionId, ver.id))
      .orderBy(asc(quotationItems.position)),
    db
      .select()
      .from(quotationDecisions)
      .where(and(eq(quotationDecisions.quotationId, quo.id), eq(quotationDecisions.quotationVersionId, ver.id)))
      .limit(1),
  ]);

  const companySnap = ver.companySnapshotJson as QuotationRenderData["company"];
  const clientSnap = ver.clientSnapshotJson as QuotationRenderData["client"];
  const latestDecision = decisions[0] ?? null;
  const selectedOpt = latestDecision?.selectedOptionId
    ? options.find((o) => o.id === latestDecision.selectedOptionId)
    : undefined;

  return {
    id: quo.id,
    quotationNumber: quo.quotationNumber,
    versionNumber: ver.versionNumber,
    title: quo.title,
    status: quo.status,
    currency: quo.currency,
    issueDate: quo.issueDate,
    validUntil: quo.validUntil,
    taxMode: quo.taxMode as "exclusive" | "inclusive",
    selectedOptionId: quo.selectedOptionId,
    company: {
      displayName: companySnap.displayName,
      legalName: companySnap.legalName,
      email: companySnap.email,
      phone: companySnap.phone,
      address: companySnap.address,
    },
    client: {
      // Only expose the client name and contact person on the public page; no internal notes or unrelated data.
      name: clientSnap.name,
      contactPerson: clientSnap.contactPerson,
    },
    proposalOverview: ver.proposalOverview,
    paymentTerms: ver.paymentTerms,
    termsAndConditions: ver.termsAndConditions,
    exclusions: ver.exclusions,
    notes: ver.notes,
    canRespond: quo.status === "sent" || quo.status === "viewed",
    decisionSummary: latestDecision
      ? {
          decision: latestDecision.decision,
          selectedOptionTitle: selectedOpt?.title ?? null,
          comment: latestDecision.comment,
          decidedAt: latestDecision.decidedAt,
        }
      : null,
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
      subtotal: o.subtotal,
      discountTotal: o.discountTotal,
      taxTotal: o.taxTotal,
      adjustmentTotal: o.adjustmentTotal,
      grandTotal: o.grandTotal,
      items: items
        .filter((i) => i.optionId === o.id)
        .map((i) => ({
          id: i.id,
          title: i.title,
          description: i.description,
          quantity: i.quantity,
          unitPrice: i.unitPrice,
          discountAmount: i.discountAmount,
          taxRate: i.taxRate,
          taxAmount: i.taxAmount,
          lineTotal: i.lineTotal,
        })),
    })),
  };
}

export async function submitPublicDecision(
  rawToken: string,
  rawInput: { decision: "accepted" | "rejected"; selectedOptionId?: string | null; comment?: string | null },
  evidence: { userAgent?: string | null; ipHash?: string | null } = {},
) {
  const input = publicDecisionSchema.parse(rawInput);
  const tokenHash = hashPublicToken(rawToken);

  const result = await withTransaction(async (tx) => {
    const [quo] = await tx
      .select()
      .from(quotations)
      .where(eq(quotations.publicTokenHash, tokenHash))
      .limit(1)
      .for("update");
    if (!quo || quo.publicTokenRevokedAt) {
      throw new DomainError("NOT_FOUND", "This quotation link is invalid or has been revoked.");
    }
    if (quo.publicTokenExpiresAt && quo.publicTokenExpiresAt <= new Date()) {
      throw new DomainError("FORBIDDEN", "This quotation link has expired.");
    }

    const [company] = await tx.select({ timezone: companies.timezone }).from(companies).where(eq(companies.id, quo.companyId)).limit(1);
    if (company && quo.validUntil < todayInTz(company.timezone)) {
      await tx.update(quotations).set({ status: "expired" }).where(eq(quotations.id, quo.id));
      throw new DomainError("CONFLICT", "This quotation has expired and can no longer be accepted.");
    }

    if (quo.status !== "sent" && quo.status !== "viewed") {
      throw new DomainError("CONFLICT", `This quotation has already been ${quo.status}.`);
    }
    if (!quo.currentVersionId) throw new DomainError("CONFLICT", "Quotation version missing.");

    const [ver] = await tx
      .select()
      .from(quotationVersions)
      .where(eq(quotationVersions.id, quo.currentVersionId))
      .limit(1);
    if (!ver) throw new DomainError("NOT_FOUND", "Quotation version not found.");

    const options = await tx
      .select()
      .from(quotationOptions)
      .where(eq(quotationOptions.quotationVersionId, ver.id))
      .orderBy(asc(quotationOptions.position));

    let chosenOption: (typeof options)[number] | null = null;
    if (input.decision === "accepted") {
      if (!input.selectedOptionId) {
        if (options.length === 1) {
          chosenOption = options[0]!;
        } else {
          throw new DomainError("VALIDATION", "Please select one pricing option before accepting.");
        }
      } else {
        chosenOption = options.find((o) => o.id === input.selectedOptionId) ?? null;
        if (!chosenOption) {
          throw new DomainError("VALIDATION", "Selected pricing option is not part of this quotation.");
        }
      }
    }

    const decidedAt = new Date();
    const [dec] = await tx
      .insert(quotationDecisions)
      .values({
        companyId: quo.companyId,
        quotationId: quo.id,
        quotationVersionId: ver.id,
        selectedOptionId: chosenOption?.id ?? null,
        decision: input.decision,
        comment: input.comment,
        actorType: "client_link",
        evidenceJson: {
          userAgent: evidence.userAgent ?? null,
          ipHash: evidence.ipHash ?? null,
          decidedAt: decidedAt.toISOString(),
        },
        decidedAt,
      })
      .returning();

    const nextStatus = input.decision === "accepted" ? "accepted" : "rejected";
    await tx
      .update(quotations)
      .set({
        status: nextStatus,
        selectedOptionId: chosenOption?.id ?? null,
      })
      .where(eq(quotations.id, quo.id));

    // Re-render acceptance snapshot into version HTML + clear old pdfFileId so future downloads reflect acceptance.
    const items = await tx
      .select()
      .from(quotationItems)
      .where(eq(quotationItems.quotationVersionId, ver.id))
      .orderBy(asc(quotationItems.position));
    const tplVer = ver.templateVersionId
      ? (await tx.select().from(quotationTemplateVersions).where(eq(quotationTemplateVersions.id, ver.templateVersionId)).limit(1))[0] ??
        (await ensureDefaultTemplateVersion(tx, quo.companyId, quo.createdBy))
      : await ensureDefaultTemplateVersion(tx, quo.companyId, quo.createdBy);

    const acceptanceSummary =
      input.decision === "accepted"
        ? `Accepted option "${chosenOption?.title}" on ${decidedAt.toISOString()}.${input.comment ? ` Client note: ${input.comment}` : ""}`
        : `Rejected on ${decidedAt.toISOString()}.${input.comment ? ` Reason: ${input.comment}` : ""}`;

    const renderedHtml = renderQuotationDocument(tplVer, {
      quotationNumber: quo.quotationNumber,
      versionNumber: ver.versionNumber,
      title: quo.title,
      issueDate: quo.issueDate,
      validUntil: quo.validUntil,
      currency: quo.currency,
      taxMode: quo.taxMode as "exclusive" | "inclusive",
      company: ver.companySnapshotJson as QuotationRenderData["company"],
      client: ver.clientSnapshotJson as QuotationRenderData["client"],
      proposalOverview: ver.proposalOverview,
      paymentTerms: ver.paymentTerms,
      termsAndConditions: ver.termsAndConditions,
      exclusions: ver.exclusions,
      notes: ver.notes,
      selectedOptionId: chosenOption?.id ?? null,
      acceptanceSummary,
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
        subtotal: o.subtotal,
        discountTotal: o.discountTotal,
        taxTotal: o.taxTotal,
        adjustmentTotal: o.adjustmentTotal,
        grandTotal: o.grandTotal,
        items: items
          .filter((i) => i.optionId === o.id)
          .map((i) => ({
            title: i.title,
            description: i.description,
            quantity: i.quantity,
            unitPrice: i.unitPrice,
            discountType: i.discountType,
            discountValue: i.discountValue,
            discountAmount: i.discountAmount,
            taxRate: i.taxRate,
            taxAmount: i.taxAmount,
            lineTotal: i.lineTotal,
          })),
      })),
    });

    await tx
      .update(quotationVersions)
      .set({ renderedHtml, pdfFileId: null })
      .where(eq(quotationVersions.id, ver.id));

    // Find internal owner & quotation managers to notify.
    const [ownerEmp] = await tx
      .select({ userId: employees.userId })
      .from(employees)
      .where(eq(employees.id, quo.ownerEmployeeId))
      .limit(1);

    const approvers = await tx
      .select({ userId: userRoles.userId })
      .from(userRoles)
      .innerJoin(rolePermissions, eq(rolePermissions.roleId, userRoles.roleId))
      .innerJoin(permissions, eq(permissions.id, rolePermissions.permissionId))
      .where(and(eq(userRoles.companyId, quo.companyId), inArray(permissions.key, ["quotation.convert_project", "quotation.approve"])));

    const notifyUserIds = [
      ...new Set([ownerEmp?.userId, ...approvers.map((a) => a.userId)].filter((u): u is string => !!u)),
    ];

    return {
      decisionId: dec.id,
      status: nextStatus,
      quotationId: quo.id,
      quotationNumber: quo.quotationNumber,
      title: quo.title,
      versionNumber: ver.versionNumber,
      chosenOptionTitle: chosenOption?.title ?? null,
      notifyUserIds,
    };
  });

  if (result.notifyUserIds.length > 0) {
    await notify({
      type: `quotation.${result.status}`,
      userIds: result.notifyUserIds,
      entity: { type: "quotation", id: result.quotationId },
      eventKey: `quotation:${result.quotationId}:v${result.versionNumber}:${result.status}`,
      title: `Quotation ${result.quotationNumber} ${result.status}`,
      body: result.chosenOptionTitle
        ? `${result.title} — Client selected "${result.chosenOptionTitle}".`
        : result.title,
    });
  }

  return result;
}

export async function getPublicQuotationPdf(rawToken: string): Promise<{ pdfBytes: Buffer; filename: string }> {
  const quo = await loadQuotationByRawToken(rawToken);
  if (quo.status === "cancelled") {
    throw new DomainError("FORBIDDEN", "This quotation has been cancelled.");
  }
  if (!quo.currentVersionId) throw new DomainError("NOT_FOUND", "Quotation version not found.");
  const [ver] = await db
    .select()
    .from(quotationVersions)
    .where(eq(quotationVersions.id, quo.currentVersionId))
    .limit(1);
  if (!ver) throw new DomainError("NOT_FOUND", "Quotation version not found.");

  if (ver.pdfFileId) {
    const f = await findStoredFileById(db, quo.companyId, ver.pdfFileId);
    if (f) {
      return {
        pdfBytes: await loadStoredPdf(f.storageKey),
        filename: `${quo.quotationNumber}-v${ver.versionNumber}.pdf`,
      };
    }
  }

  const pdfBytes = await renderHtmlToPdfBuffer(ver.renderedHtml);
  await withTransaction(async (tx) => {
    const pdfFileId = await storeQuotationPdf(tx, {
      companyId: quo.companyId,
      uploadedBy: null,
      fileName: `${quo.quotationNumber}-v${ver.versionNumber}.pdf`,
      pdfBytes,
    });
    await tx.update(quotationVersions).set({ pdfFileId }).where(eq(quotationVersions.id, ver.id));
  });
  return { pdfBytes, filename: `${quo.quotationNumber}-v${ver.versionNumber}.pdf` };
}

export async function getOrCreatePublicLink(actor: Actor, quotationId: string): Promise<{ url: string }> {
  requirePermission(actor, "quotation.send");
  const rawToken = await withTransaction(async (tx) => {
    const [quo] = await tx
      .select()
      .from(quotations)
      .where(and(eq(quotations.id, quotationId), eq(quotations.companyId, actor.companyId)))
      .limit(1);
    if (!quo) throw new DomainError("NOT_FOUND", "Quotation not found");
    const now = new Date();
    if (
      quo.publicTokenHash &&
      quo.publicTokenEncrypted &&
      !quo.publicTokenRevokedAt &&
      (!quo.publicTokenExpiresAt || quo.publicTokenExpiresAt > now)
    ) {
      const dec = decryptPublicToken(quo.publicTokenEncrypted);
      if (dec) return dec;
    }
    const { rawToken: fresh, tokenHash, tokenEncrypted } = generatePublicToken();
    const exp = new Date(`${quo.validUntil}T23:59:59.000Z`);
    await tx
      .update(quotations)
      .set({
        publicTokenHash: tokenHash,
        publicTokenEncrypted: tokenEncrypted,
        publicTokenExpiresAt: new Date(exp.getTime() + 7 * 24 * 60 * 60 * 1000),
        publicTokenRevokedAt: null,
      })
      .where(eq(quotations.id, quotationId));
    await audit.record(tx, { actor, entity: "quotation", entityId: quotationId, action: "quotation.public_link_issued" });
    return fresh;
  });
  return { url: `${env.APP_URL.replace(/\/$/, "")}/q/${rawToken}` };
}

export async function revokePublicLink(actor: Actor, quotationId: string): Promise<void> {
  requirePermission(actor, "quotation.send");
  await withTransaction(async (tx) => {
    const [quo] = await tx
      .select({ id: quotations.id })
      .from(quotations)
      .where(and(eq(quotations.id, quotationId), eq(quotations.companyId, actor.companyId)))
      .limit(1);
    if (!quo) throw new DomainError("NOT_FOUND", "Quotation not found");
    await tx
      .update(quotations)
      .set({
        publicTokenHash: null,
        publicTokenEncrypted: null,
        publicTokenRevokedAt: new Date(),
      })
      .where(eq(quotations.id, quotationId));
    await audit.record(tx, { actor, entity: "quotation", entityId: quotationId, action: "quotation.public_link_revoked" });
  });
}
