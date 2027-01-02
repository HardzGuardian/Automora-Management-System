import "server-only";
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db, withTransaction, type Tx } from "@/db";
import { idempotencyKeys, quotationCommunications, quotations, quotationVersions } from "@/db/schema";
import type { Actor } from "@/lib/auth/actor";
import { sendEmail } from "@/lib/email/send";
import { env } from "@/lib/env";
import { DomainError } from "@/lib/errors";
import { beginIdempotentOperation, completeIdempotentOperation } from "@/lib/idempotency/with-idempotency";
import { requirePermission } from "@/lib/permissions";
import { isWhatsAppConfigured, sendWhatsAppMessage } from "@/lib/whatsapp/client";
import { audit } from "@/modules/audit";
import { getQuotationDefaults, whatsAppConfig } from "@/modules/settings";
import { escapeHtml } from "./html";
import { findStoredFileById, loadStoredPdf, renderHtmlToPdfBuffer, storeQuotationPdf } from "./pdf";
import { sendEmailSchema, sendWhatsAppSchema } from "./schemas";
import { decryptPublicToken, generatePublicToken } from "./tokens";

export type SendResult = {
  communicationId: string;
  status: "sent" | "failed";
  providerMessageId: string | null;
  errorMessage: string | null;
  publicUrl: string;
};

function publicTokenExpiryFromValidUntil(validUntil: string): Date {
  // Valid until end of the validity day UTC + 7 days grace for reading expired notice.
  const base = new Date(`${validUntil}T23:59:59.000Z`);
  return new Date(base.getTime() + 7 * 24 * 60 * 60 * 1000);
}

async function ensureActivePublicToken(tx: Tx, quo: typeof quotations.$inferSelect): Promise<string> {
  const now = new Date();
  if (
    quo.publicTokenHash &&
    quo.publicTokenEncrypted &&
    !quo.publicTokenRevokedAt &&
    (!quo.publicTokenExpiresAt || quo.publicTokenExpiresAt > now)
  ) {
    const existing = decryptPublicToken(quo.publicTokenEncrypted);
    if (existing) return existing;
  }
  const { rawToken, tokenHash, tokenEncrypted } = generatePublicToken();
  await tx
    .update(quotations)
    .set({
      publicTokenHash: tokenHash,
      publicTokenEncrypted: tokenEncrypted,
      publicTokenExpiresAt: publicTokenExpiryFromValidUntil(quo.validUntil),
      publicTokenRevokedAt: null,
    })
    .where(eq(quotations.id, quo.id));
  return rawToken;
}

async function ensureVersionPdfBuffer(
  tx: Tx,
  actor: Actor,
  quo: typeof quotations.$inferSelect,
  ver: typeof quotationVersions.$inferSelect,
): Promise<{ pdfBytes: Buffer; pdfFileId: string }> {
  if (ver.pdfFileId) {
    const f = await findStoredFileById(tx, actor.companyId, ver.pdfFileId);
    if (f) {
      return { pdfBytes: await loadStoredPdf(f.storageKey), pdfFileId: f.id };
    }
  }
  const pdfBytes = await renderHtmlToPdfBuffer(ver.renderedHtml);
  const fileName = `${quo.quotationNumber}-v${ver.versionNumber}.pdf`;
  const pdfFileId = await storeQuotationPdf(tx, {
    companyId: actor.companyId,
    uploadedBy: actor.userId,
    fileName,
    pdfBytes,
  });
  await tx.update(quotationVersions).set({ pdfFileId }).where(eq(quotationVersions.id, ver.id));
  return { pdfBytes, pdfFileId };
}

function sanitizeProviderError(err: unknown): string {
  const msg = err instanceof Error ? err.message : "Delivery failed";
  return msg.replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]").slice(0, 400);
}

async function prepareForSend(actor: Actor, quotationId: string) {
  const defaults = await getQuotationDefaults(actor.companyId);
  return withTransaction(async (tx) => {
    const [quo] = await tx
      .select()
      .from(quotations)
      .where(and(eq(quotations.id, quotationId), eq(quotations.companyId, actor.companyId)))
      .limit(1)
      .for("update");
    if (!quo) throw new DomainError("NOT_FOUND", "Quotation not found");
    if (["accepted", "rejected", "converted", "cancelled", "expired"].includes(quo.status)) {
      throw new DomainError("CONFLICT", `Cannot send a ${quo.status} quotation.`);
    }
    if (!quo.currentVersionId) throw new DomainError("CONFLICT", "Quotation version missing");
    const [ver] = await tx
      .select()
      .from(quotationVersions)
      .where(eq(quotationVersions.id, quo.currentVersionId))
      .limit(1);
    if (!ver) throw new DomainError("NOT_FOUND", "Quotation version not found");

    if (defaults.requireApproval && !ver.approvedAt) {
      throw new DomainError("CONFLICT", "This quotation requires internal approval before sending.");
    }
    if (quo.status === "pending_approval" && !ver.approvedAt) {
      throw new DomainError("CONFLICT", "Quotation is pending approval.");
    }

    const rawToken = await ensureActivePublicToken(tx, quo);
    const { pdfBytes } = await ensureVersionPdfBuffer(tx, actor, quo, ver);
    return { quo, ver, rawToken, pdfBytes };
  });
}

export async function sendQuotationEmail(
  actor: Actor,
  quotationId: string,
  rawInput: { to: string; subject: string; message: string; idempotencyKey?: string; retriedFromId?: string },
): Promise<SendResult> {
  requirePermission(actor, "quotation.send");
  const input = sendEmailSchema.parse(rawInput);

  if (input.idempotencyKey) {
    const reqHash = createHash("sha256").update(JSON.stringify({ quotationId, ...input })).digest("hex");
    const existing = await withTransaction((tx) =>
      beginIdempotentOperation(tx, {
        companyId: actor.companyId,
        key: input.idempotencyKey!,
        operation: "quotation.send_email",
        requestHash: reqHash,
      }),
    );
    if (existing.replay) return existing.response as SendResult;

    const result = await executeEmailSend(actor, quotationId, input);
    await withTransaction(async (tx) => {
      const [claim] = await tx
        .select({ id: idempotencyKeys.id })
        .from(idempotencyKeys)
        .where(
          and(
            eq(idempotencyKeys.companyId, actor.companyId),
            eq(idempotencyKeys.idempotencyKey, input.idempotencyKey!),
          ),
        )
        .limit(1);
      if (claim) await completeIdempotentOperation(tx, claim.id, "quotation", quotationId, result);
    });
    return result;
  }

  return executeEmailSend(actor, quotationId, input);
}

async function executeEmailSend(
  actor: Actor,
  quotationId: string,
  input: ReturnType<typeof sendEmailSchema.parse>,
): Promise<SendResult> {
  const { quo, ver, rawToken, pdfBytes } = await prepareForSend(actor, quotationId);
  const publicUrl = `${env.APP_URL.replace(/\/$/, "")}/q/${rawToken}`;

  const textBody = `${input.message}\n\nReview and accept this quotation online:\n${publicUrl}\n`;
  const htmlBody = `<p>${escapeHtml(input.message).replace(/\n/g, "<br/>")}</p><p><a href="${escapeHtml(publicUrl)}" style="display:inline-block;padding:10px 18px;background:#167C50;color:#fff;text-decoration:none;border-radius:6px;font-weight:600;">Review &amp; Accept Quotation</a></p><p style="font-size:12px;color:#555;">Direct link: ${escapeHtml(publicUrl)}</p>`;

  try {
    const sent = await sendEmail({
      companyId: actor.companyId,
      to: input.to,
      subject: input.subject,
      text: textBody,
      html: htmlBody,
      attachments: [
        {
          filename: `${quo.quotationNumber}-v${ver.versionNumber}.pdf`,
          content: pdfBytes,
          contentType: "application/pdf",
        },
      ],
    });

    const commId = await withTransaction(async (tx) => {
      const [comm] = await tx
        .insert(quotationCommunications)
        .values({
          companyId: actor.companyId,
          quotationId: quo.id,
          quotationVersionId: ver.id,
          channel: "email",
          recipient: input.to,
          subjectOrTemplate: input.subject,
          messagePreview: input.message.slice(0, 500),
          status: "sent",
          providerMessageId: sent.messageId,
          retriedFromId: input.retriedFromId ?? null,
          sentBy: actor.userId,
        })
        .returning({ id: quotationCommunications.id });

      if (quo.status === "draft" || quo.status === "pending_approval") {
        await tx.update(quotations).set({ status: "sent", updatedBy: actor.userId }).where(eq(quotations.id, quo.id));
      }
      if (!ver.sentAt) {
        await tx.update(quotationVersions).set({ sentAt: new Date() }).where(eq(quotationVersions.id, ver.id));
      }
      await audit.record(tx, {
        actor,
        entity: "quotation",
        entityId: quo.id,
        action: "quotation.sent_email",
        after: { to: input.to, versionNumber: ver.versionNumber, providerMessageId: sent.messageId },
      });
      return comm.id;
    });

    return { communicationId: commId, status: "sent", providerMessageId: sent.messageId, errorMessage: null, publicUrl };
  } catch (err) {
    const reason = sanitizeProviderError(err);
    const commId = await withTransaction(async (tx) => {
      const [comm] = await tx
        .insert(quotationCommunications)
        .values({
          companyId: actor.companyId,
          quotationId: quo.id,
          quotationVersionId: ver.id,
          channel: "email",
          recipient: input.to,
          subjectOrTemplate: input.subject,
          messagePreview: input.message.slice(0, 500),
          status: "failed",
          errorMessage: reason,
          retriedFromId: input.retriedFromId ?? null,
          sentBy: actor.userId,
        })
        .returning({ id: quotationCommunications.id });

      await audit.record(tx, {
        actor,
        entity: "quotation",
        entityId: quo.id,
        action: "quotation.send_email_failed",
        after: { to: input.to, reason },
      });
      return comm.id;
    });
    return { communicationId: commId, status: "failed", providerMessageId: null, errorMessage: reason, publicUrl };
  }
}

export async function sendQuotationWhatsApp(
  actor: Actor,
  quotationId: string,
  rawInput: { to: string; message: string; templateName?: string | null; idempotencyKey?: string; retriedFromId?: string },
): Promise<SendResult> {
  requirePermission(actor, "quotation.send");
  const input = sendWhatsAppSchema.parse(rawInput);

  if (!isWhatsAppConfigured(await whatsAppConfig(actor.companyId))) {
    throw new DomainError(
      "CONFLICT",
      "WhatsApp Cloud API is not configured. Ask an administrator to configure Settings > WhatsApp API.",
    );
  }

  const { quo, ver, rawToken } = await prepareForSend(actor, quotationId);
  const publicUrl = `${env.APP_URL.replace(/\/$/, "")}/q/${rawToken}`;
  const fullMessage = `${input.message}\n\nView & respond: ${publicUrl}`;

  try {
    const sent = await sendWhatsAppMessage({
      to: input.to,
      message: fullMessage,
      templateName: input.templateName,
    }, await whatsAppConfig(actor.companyId));

    const commId = await withTransaction(async (tx) => {
      const [comm] = await tx
        .insert(quotationCommunications)
        .values({
          companyId: actor.companyId,
          quotationId: quo.id,
          quotationVersionId: ver.id,
          channel: "whatsapp",
          recipient: input.to,
          subjectOrTemplate: input.templateName ?? "text",
          messagePreview: fullMessage.slice(0, 500),
          status: "sent",
          providerMessageId: sent.providerMessageId,
          retriedFromId: input.retriedFromId ?? null,
          sentBy: actor.userId,
        })
        .returning({ id: quotationCommunications.id });

      if (quo.status === "draft" || quo.status === "pending_approval") {
        await tx.update(quotations).set({ status: "sent", updatedBy: actor.userId }).where(eq(quotations.id, quo.id));
      }
      if (!ver.sentAt) {
        await tx.update(quotationVersions).set({ sentAt: new Date() }).where(eq(quotationVersions.id, ver.id));
      }
      await audit.record(tx, {
        actor,
        entity: "quotation",
        entityId: quo.id,
        action: "quotation.sent_whatsapp",
        after: { to: input.to, versionNumber: ver.versionNumber, providerMessageId: sent.providerMessageId },
      });
      return comm.id;
    });

    return {
      communicationId: commId,
      status: "sent",
      providerMessageId: sent.providerMessageId,
      errorMessage: null,
      publicUrl,
    };
  } catch (err) {
    const reason = sanitizeProviderError(err);
    const commId = await withTransaction(async (tx) => {
      const [comm] = await tx
        .insert(quotationCommunications)
        .values({
          companyId: actor.companyId,
          quotationId: quo.id,
          quotationVersionId: ver.id,
          channel: "whatsapp",
          recipient: input.to,
          subjectOrTemplate: input.templateName ?? "text",
          messagePreview: fullMessage.slice(0, 500),
          status: "failed",
          errorMessage: reason,
          retriedFromId: input.retriedFromId ?? null,
          sentBy: actor.userId,
        })
        .returning({ id: quotationCommunications.id });

      await audit.record(tx, {
        actor,
        entity: "quotation",
        entityId: quo.id,
        action: "quotation.send_whatsapp_failed",
        after: { to: input.to, reason },
      });
      return comm.id;
    });

    return { communicationId: commId, status: "failed", providerMessageId: null, errorMessage: reason, publicUrl };
  }
}

export async function updateWhatsAppWebhookStatus(
  providerMessageId: string,
  status: "sent" | "delivered" | "read" | "failed",
  errorMessage?: string | null,
  companyId?: string,
): Promise<boolean> {
  const [existing] = await db
    .select({ id: quotationCommunications.id })
    .from(quotationCommunications)
    .where(and(companyId ? eq(quotationCommunications.companyId, companyId) : undefined, eq(quotationCommunications.channel, "whatsapp"), eq(quotationCommunications.providerMessageId, providerMessageId)))
    .limit(1);
  if (!existing) return false;
  await db
    .update(quotationCommunications)
    .set({
      status,
      ...(errorMessage ? { errorMessage: errorMessage.slice(0, 400) } : {}),
    })
    .where(eq(quotationCommunications.id, existing.id));
  return true;
}

export async function getOrGenerateVersionPdf(actor: Actor, quotationId: string): Promise<{ pdfBytes: Buffer; filename: string }> {
  requirePermission(actor, "quotation.view");
  return withTransaction(async (tx) => {
    const [quo] = await tx
      .select()
      .from(quotations)
      .where(and(eq(quotations.id, quotationId), eq(quotations.companyId, actor.companyId)))
      .limit(1);
    if (!quo || !quo.currentVersionId) throw new DomainError("NOT_FOUND", "Quotation not found");
    const [ver] = await tx
      .select()
      .from(quotationVersions)
      .where(eq(quotationVersions.id, quo.currentVersionId))
      .limit(1);
    if (!ver) throw new DomainError("NOT_FOUND", "Quotation version not found");

    if (ver.pdfFileId) {
      const f = await findStoredFileById(tx, actor.companyId, ver.pdfFileId);
      if (f) {
        return {
          pdfBytes: await loadStoredPdf(f.storageKey),
          filename: `${quo.quotationNumber}-v${ver.versionNumber}.pdf`,
        };
      }
    }

    const pdfBytes = await renderHtmlToPdfBuffer(ver.renderedHtml);
    return { pdfBytes, filename: `${quo.quotationNumber}-v${ver.versionNumber}.pdf` };
  });
}
