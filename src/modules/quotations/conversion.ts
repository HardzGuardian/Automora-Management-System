import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { and, asc, eq, inArray } from "drizzle-orm";
import { withTransaction } from "@/db";
import {
  clients,
  companies,
  employees,
  idempotencyKeys,
  projectMembers,
  projectMilestones,
  projects,
  projectTeams,
  quotationItems,
  quotationOptions,
  quotationProjectLinks,
  quotations,
  quotationVersions,
  teams,
} from "@/db/schema";
import type { Actor } from "@/lib/auth/actor";
import { nextCode } from "@/lib/codes";
import { addDays, todayInTz } from "@/lib/dates";
import { DomainError } from "@/lib/errors";
import { beginIdempotentOperation, completeIdempotentOperation } from "@/lib/idempotency/with-idempotency";
import { fromMinor, mul, toMinor } from "@/lib/money";
import { requirePermission } from "@/lib/permissions";
import { audit } from "@/modules/audit";
import { assertAssignable } from "@/modules/employees";
import { createInvoiceDraft } from "@/modules/finance";
import { getCreationDefaults } from "@/modules/settings";
import { convertToProjectSchema, prepareInvoiceSchema } from "./schemas";

export type ConversionResult = {
  quotationId: string;
  projectId: string;
  projectCode: string;
  alreadyConverted: boolean;
};

export async function convertQuotationToProject(
  actor: Actor,
  quotationId: string,
  rawInput: {
    name: string;
    ownerEmployeeId: string;
    startDate?: string | null;
    dueDate?: string | null;
    teamIds?: string[];
    milestones?: Array<{ name: string; dueDate?: string | null }>;
    idempotencyKey?: string;
  },
): Promise<ConversionResult> {
  requirePermission(actor, "quotation.convert_project");
  requirePermission(actor, "projects.create");
  const input = convertToProjectSchema.parse(rawInput);

  if (input.startDate && input.dueDate && input.startDate > input.dueDate) {
    throw new DomainError("VALIDATION", "Project due date cannot be before start date.");
  }

  return withTransaction(async (tx) => {
    let claimId: string | null = null;
    if (input.idempotencyKey) {
      const reqHash = createHash("sha256").update(JSON.stringify({ quotationId, ...input })).digest("hex");
      const claim = await beginIdempotentOperation(tx, {
        companyId: actor.companyId,
        key: input.idempotencyKey,
        operation: "quotation.convert_project",
        requestHash: reqHash,
      });
      if (claim.replay) return claim.response as ConversionResult;
      claimId = claim.id;
    }

    const [quo] = await tx
      .select()
      .from(quotations)
      .where(and(eq(quotations.id, quotationId), eq(quotations.companyId, actor.companyId)))
      .limit(1)
      .for("update");
    if (!quo) throw new DomainError("NOT_FOUND", "Quotation not found");

    const [existingLink] = await tx
      .select()
      .from(quotationProjectLinks)
      .where(and(eq(quotationProjectLinks.companyId, actor.companyId), eq(quotationProjectLinks.quotationId, quotationId)))
      .limit(1);

    if (existingLink) {
      const [existingProj] = await tx
        .select({ id: projects.id, projectCode: projects.projectCode })
        .from(projects)
        .where(eq(projects.id, existingLink.projectId))
        .limit(1);
      if (claimId && existingProj) {
        const replayRes: ConversionResult = {
          quotationId,
          projectId: existingProj.id,
          projectCode: existingProj.projectCode,
          alreadyConverted: true,
        };
        await completeIdempotentOperation(tx, claimId, "project", existingProj.id, replayRes);
        return replayRes;
      }
      throw new DomainError("CONFLICT", "This quotation has already been converted to a project.");
    }

    if (quo.status !== "accepted") {
      throw new DomainError("CONFLICT", "Only accepted quotations can be converted into a project.");
    }
    if (!quo.currentVersionId || !quo.selectedOptionId) {
      throw new DomainError("CONFLICT", "Accepted quotation must have a selected pricing option.");
    }

    const [client] = await tx
      .select({ id: clients.id, archivedAt: clients.archivedAt })
      .from(clients)
      .where(and(eq(clients.id, quo.clientId), eq(clients.companyId, actor.companyId)))
      .limit(1);
    if (!client) throw new DomainError("NOT_FOUND", "Client not found");
    if (client.archivedAt) throw new DomainError("VALIDATION", "Cannot create a project for an archived client.");

    await assertAssignable(tx, actor.companyId, input.ownerEmployeeId);

    const [ver] = await tx
      .select()
      .from(quotationVersions)
      .where(eq(quotationVersions.id, quo.currentVersionId))
      .limit(1);
    const [opt] = await tx
      .select()
      .from(quotationOptions)
      .where(and(eq(quotationOptions.id, quo.selectedOptionId), eq(quotationOptions.quotationVersionId, quo.currentVersionId)))
      .limit(1);
    if (!ver || !opt) throw new DomainError("CONFLICT", "Selected quotation option snapshot not found.");

    const descParts = [
      `Converted from quotation ${quo.quotationNumber} (v${ver.versionNumber}) — Option: ${opt.title}`,
      ver.proposalOverview ? `\n\nOverview:\n${ver.proposalOverview}` : "",
      opt.scopeOfWork ? `\n\nScope of Work:\n${opt.scopeOfWork}` : "",
      opt.deliverables ? `\n\nDeliverables:\n${opt.deliverables}` : "",
    ].join("");

    const projectCode = await nextCode(tx, actor.companyId, "PRJ");
    const [project] = await tx
      .insert(projects)
      .values({
        companyId: actor.companyId,
        projectCode,
        name: input.name,
        description: descParts,
        type: "Client",
        clientId: quo.clientId,
        ownerEmployeeId: input.ownerEmployeeId,
        startDate: input.startDate ?? null,
        dueDate: input.dueDate ?? null,
        status: "Planning",
        budgetAmount: opt.grandTotal,
        currency: quo.currency,
      })
      .returning();

    await tx.insert(projectMembers).values({
      companyId: actor.companyId,
      projectId: project.id,
      employeeId: input.ownerEmployeeId,
      membershipRole: "owner",
    });

    if (input.teamIds.length > 0) {
      const validTeams = await tx
        .select({ id: teams.id })
        .from(teams)
        .where(and(eq(teams.companyId, actor.companyId), inArray(teams.id, input.teamIds)));
      if (validTeams.length > 0) {
        await tx
          .insert(projectTeams)
          .values(validTeams.map((t) => ({ companyId: actor.companyId, projectId: project.id, teamId: t.id })))
          .onConflictDoNothing();
      }
    }

    if (input.milestones.length > 0) {
      await tx.insert(projectMilestones).values(
        input.milestones.map((m) => ({
          companyId: actor.companyId,
          projectId: project.id,
          name: m.name,
          dueDate: m.dueDate ?? null,
        })),
      );
    }

    await tx.insert(quotationProjectLinks).values({
      companyId: actor.companyId,
      quotationId: quo.id,
      quotationVersionId: ver.id,
      selectedOptionId: opt.id,
      projectId: project.id,
      convertedBy: actor.userId,
    });

    await tx
      .update(quotations)
      .set({ status: "converted", updatedBy: actor.userId })
      .where(eq(quotations.id, quo.id));

    await audit.record(tx, {
      actor,
      entity: "project",
      entityId: project.id,
      action: "project.created",
      after: { projectCode, name: project.name, clientId: quo.clientId, fromQuotationId: quo.id },
    });
    await audit.record(tx, {
      actor,
      entity: "quotation",
      entityId: quo.id,
      action: "quotation.converted_to_project",
      after: { projectId: project.id, projectCode, selectedOptionId: opt.id },
    });

    const result: ConversionResult = {
      quotationId: quo.id,
      projectId: project.id,
      projectCode,
      alreadyConverted: false,
    };

    if (claimId) {
      await completeIdempotentOperation(tx, claimId, "project", project.id, result);
    }
    void idempotencyKeys;
    void employees;
    return result;
  });
}

export async function prepareInvoiceFromQuotation(
  actor: Actor,
  quotationId: string,
  rawInput: { mode?: "full" | "advance"; advancePercent?: number; dueDate?: string } = {},
): Promise<{ invoiceId: string }> {
  requirePermission(actor, "quotation.view");
  requirePermission(actor, "finance.invoices.create");
  const input = prepareInvoiceSchema.parse(rawInput);

  const prep = await withTransaction(async (tx) => {
    const [quo] = await tx
      .select()
      .from(quotations)
      .where(and(eq(quotations.id, quotationId), eq(quotations.companyId, actor.companyId)))
      .limit(1);
    if (!quo) throw new DomainError("NOT_FOUND", "Quotation not found");
    if (quo.status !== "accepted" && quo.status !== "converted") {
      throw new DomainError("CONFLICT", "Only accepted or converted quotations can prepare an invoice.");
    }
    if (!quo.currentVersionId || !quo.selectedOptionId) {
      throw new DomainError("CONFLICT", "Quotation has no selected pricing option.");
    }

    const [opt] = await tx
      .select()
      .from(quotationOptions)
      .where(and(eq(quotationOptions.id, quo.selectedOptionId), eq(quotationOptions.quotationVersionId, quo.currentVersionId)))
      .limit(1);
    if (!opt) throw new DomainError("NOT_FOUND", "Selected pricing option not found");

    const items = await tx
      .select()
      .from(quotationItems)
      .where(eq(quotationItems.optionId, opt.id))
      .orderBy(asc(quotationItems.position));

    const [link] = await tx
      .select()
      .from(quotationProjectLinks)
      .where(and(eq(quotationProjectLinks.quotationId, quo.id), eq(quotationProjectLinks.companyId, actor.companyId)))
      .limit(1);

    const [company] = await tx
      .select({ timezone: companies.timezone })
      .from(companies)
      .where(eq(companies.id, actor.companyId))
      .limit(1);
    const defaults = await getCreationDefaults(actor.companyId);
    const dueDate = input.dueDate ?? addDays(todayInTz(company?.timezone ?? "Asia/Kolkata"), defaults.invoiceDueDays);

    return { quo, opt, items, link, dueDate };
  });

  // Build invoice lines using existing finance draft service (which checks currency & validates lines).
  const firstLines =
    input.mode === "advance"
      ? [
          {
            description: `Advance (${input.advancePercent ?? 50}%) — ${prep.quo.quotationNumber}: ${prep.opt.title}`,
            quantity: "1",
            unitPrice: fromMinor(
              mul(
                String((input.advancePercent ?? 50) / 100),
                toMinor(prep.opt.grandTotal),
              ),
            ),
            discount: "0",
            taxRate: "0",
          },
        ]
      : prep.items
          .filter((i) => toMinor(i.unitPrice) > 0)
          .map((i) => ({
            description: `${i.title}${i.description ? ` — ${i.description}` : ""}`,
            quantity: i.quantity,
            unitPrice: i.unitPrice,
            discount: i.discountAmount,
            taxRate: i.taxRate,
          }));

  if (firstLines.length === 0) {
    throw new DomainError("VALIDATION", "Selected quotation option has no positive-priced lines to invoice.");
  }

  const draft = await createInvoiceDraft(actor, {
    clientId: prep.quo.clientId,
    projectId: prep.link?.projectId ?? null,
    dueDate: prep.dueDate,
    idempotencyKey: randomUUID(),
    items: firstLines,
  });

  if (prep.link && !prep.link.invoiceId) {
    await withTransaction(async (tx) => {
      await tx
        .update(quotationProjectLinks)
        .set({ invoiceId: draft.id })
        .where(eq(quotationProjectLinks.id, prep.link!.id));
      await audit.record(tx, {
        actor,
        entity: "quotation",
        entityId: quotationId,
        action: "quotation.invoice_prepared",
        after: { invoiceId: draft.id, mode: input.mode },
      });
    });
  }

  return { invoiceId: draft.id };
}
