import "server-only";
import { and, asc, desc, eq, inArray, isNull, ne, or } from "drizzle-orm";
import { db, withTransaction } from "@/db";
import {
  companies,
  employees,
  expenseCategories,
  expenses,
  financialAccounts,
  financialApprovals,
  partnerExpenseClaims,
  permissions,
  projects,
  reimbursements,
  rolePermissions,
  userRoles,
} from "@/db/schema";
import type { Actor } from "@/lib/auth/actor";
import { nextCode } from "@/lib/codes";
import { todayInTz } from "@/lib/dates";
import { DomainError } from "@/lib/errors";
import { beginIdempotentOperation, completeIdempotentOperation } from "@/lib/idempotency/with-idempotency";
import { fromMinor, toMinor } from "@/lib/money";
import { requirePermission } from "@/lib/permissions";
import { audit } from "@/modules/audit";
import { nextExpenseCode } from "../expenses/numbering";
import {
  postAccountMovement,
  resolveAccountForMovement,
  reverseAccountMovement,
} from "../transactions/service";
import { addMoneyStr, parseFinanceInput, parseSignedMinor, requireAnyPermission, stableRequestHash, subMoneyStr } from "../validation";
import {
  reimbursePartnerClaimSchema,
  reverseReimbursementSchema,
  reviewPartnerClaimSchema,
  submitPartnerClaimSchema,
  type ReimbursePartnerClaimInput,
  type ReverseReimbursementInput,
  type ReviewPartnerClaimInput,
  type SubmitPartnerClaimInput,
} from "./schemas";

export type PartnerClaimDTO = {
  id: string;
  claimCode: string;
  partnerEmployeeId: string;
  partnerName: string;
  expenseId: string | null;
  expenseCode: string | null;
  projectId: string | null;
  projectName: string | null;
  categoryId: string | null;
  categoryName: string | null;
  payeeName: string;
  description: string;
  expenseDate: string;
  currency: string;
  amount: string;
  reimbursedAmount: string;
  remainingAmount: string;
  status: "submitted" | "approved" | "rejected" | "queried" | "partially_reimbursed" | "reimbursed" | "cancelled";
  reviewNotes: string | null;
  submittedBy: string | null;
  submittedAt: Date;
  reimbursements?: Array<{ id: string; amount: string; reimbursementDate: string; status: string }>;
};

export async function listPartnerEligibleEmployees(actor: Actor) {
  requireAnyPermission(actor, [
    "finance.partner_claims.read",
    "finance.partner_claims.submit",
    "finance.expenses.create",
  ]);
  const allEmployees = await db
    .select({
      id: employees.id,
      employeeCode: employees.employeeCode,
      fullName: employees.fullName,
      designation: employees.designation,
      userId: employees.userId,
    })
    .from(employees)
    .where(and(eq(employees.companyId, actor.companyId), isNull(employees.archivedAt)))
    .orderBy(asc(employees.fullName));

  const submitUsers = await db
    .selectDistinct({ userId: userRoles.userId })
    .from(userRoles)
    .innerJoin(rolePermissions, eq(rolePermissions.roleId, userRoles.roleId))
    .innerJoin(permissions, eq(permissions.id, rolePermissions.permissionId))
    .where(and(eq(userRoles.companyId, actor.companyId), eq(permissions.key, "finance.partner_claims.submit")));

  const partnerUserIds = new Set(submitUsers.map((u) => u.userId));
  return allEmployees.map((e) => ({
    ...e,
    isPartnerRole: Boolean(e.userId && partnerUserIds.has(e.userId)),
  }));
}

export async function listPartnerClaims(actor: Actor, partnerEmployeeId?: string): Promise<PartnerClaimDTO[]> {
  requireAnyPermission(actor, ["finance.partner_claims.read", "finance.partner_claims.submit"]);
  const canReadAll = actor.permissions.has("finance.partner_claims.read");

  const filters = [eq(partnerExpenseClaims.companyId, actor.companyId)];
  if (partnerEmployeeId) filters.push(eq(partnerExpenseClaims.partnerEmployeeId, partnerEmployeeId));

  if (!canReadAll) {
    filters.push(
      or(eq(partnerExpenseClaims.submittedBy, actor.userId), eq(employees.userId, actor.userId))!,
    );
  }

  const rows = await db
    .select({
      id: partnerExpenseClaims.id,
      claimCode: partnerExpenseClaims.claimCode,
      partnerEmployeeId: partnerExpenseClaims.partnerEmployeeId,
      partnerName: employees.fullName,
      expenseId: partnerExpenseClaims.expenseId,
      expenseCode: expenses.expenseCode,
      projectId: partnerExpenseClaims.projectId,
      projectName: projects.name,
      categoryId: partnerExpenseClaims.categoryId,
      categoryName: expenseCategories.name,
      payeeName: partnerExpenseClaims.payeeName,
      description: partnerExpenseClaims.description,
      expenseDate: partnerExpenseClaims.expenseDate,
      currency: partnerExpenseClaims.currency,
      amount: partnerExpenseClaims.amount,
      reimbursedAmount: partnerExpenseClaims.reimbursedAmount,
      status: partnerExpenseClaims.status,
      reviewNotes: partnerExpenseClaims.reviewNotes,
      submittedBy: partnerExpenseClaims.submittedBy,
      submittedAt: partnerExpenseClaims.submittedAt,
    })
    .from(partnerExpenseClaims)
    .innerJoin(employees, eq(employees.id, partnerExpenseClaims.partnerEmployeeId))
    .leftJoin(expenses, eq(expenses.id, partnerExpenseClaims.expenseId))
    .leftJoin(projects, eq(projects.id, partnerExpenseClaims.projectId))
    .leftJoin(expenseCategories, eq(expenseCategories.id, partnerExpenseClaims.categoryId))
    .where(and(...filters))
    .orderBy(desc(partnerExpenseClaims.expenseDate), desc(partnerExpenseClaims.submittedAt));

  const claimIds = rows.map((r) => r.id);
  const reimbMap = new Map<string, Array<{ id: string; amount: string; reimbursementDate: string; status: string }>>();
  if (claimIds.length > 0) {
    const reimbRows = await db
      .select({
        id: reimbursements.id,
        claimId: reimbursements.claimId,
        amount: reimbursements.amount,
        reimbursementDate: reimbursements.reimbursementDate,
        status: reimbursements.status,
      })
      .from(reimbursements)
      .where(
        and(
          eq(reimbursements.companyId, actor.companyId),
          inArray(reimbursements.claimId, claimIds),
          ne(reimbursements.status, "reversed"),
        ),
      )
      .orderBy(desc(reimbursements.reimbursementDate));
    for (const rr of reimbRows) {
      const list = reimbMap.get(rr.claimId) ?? [];
      list.push({ id: rr.id, amount: fromMinor(toMinor(rr.amount)), reimbursementDate: rr.reimbursementDate, status: rr.status });
      reimbMap.set(rr.claimId, list);
    }
  }

  return rows.map((r) => {
    const amount = fromMinor(toMinor(r.amount));
    const reimbursedAmount = fromMinor(toMinor(r.reimbursedAmount));
    return {
      ...r,
      amount,
      reimbursedAmount,
      remainingAmount: subMoneyStr(amount, reimbursedAmount),
      reimbursements: reimbMap.get(r.id) ?? [],
    };
  });
}

export async function getPartnerClaimDetail(actor: Actor, claimId: string) {
  requireAnyPermission(actor, ["finance.partner_claims.read", "finance.partner_claims.submit"]);
  const [claim] = await listPartnerClaims(actor).then((all) => all.filter((c) => c.id === claimId));
  if (!claim) throw new DomainError("NOT_FOUND", "Partner expense claim not found.");

  const history = await db
    .select({
      id: reimbursements.id,
      accountId: reimbursements.accountId,
      accountName: financialAccounts.name,
      amount: reimbursements.amount,
      reimbursementDate: reimbursements.reimbursementDate,
      method: reimbursements.method,
      reference: reimbursements.reference,
      notes: reimbursements.notes,
      status: reimbursements.status,
      reverseReason: reimbursements.reverseReason,
    })
    .from(reimbursements)
    .innerJoin(financialAccounts, eq(financialAccounts.id, reimbursements.accountId))
    .where(and(eq(reimbursements.companyId, actor.companyId), eq(reimbursements.claimId, claimId)))
    .orderBy(desc(reimbursements.reimbursementDate), desc(reimbursements.createdAt));

  return {
    claim,
    reimbursements: history.map((h) => ({ ...h, amount: fromMinor(toMinor(h.amount)) })),
  };
}

export async function getPartnerClaimSummary(actor: Actor) {
  const claims = await listPartnerClaims(actor);
  const byPartner = new Map<
    string,
    {
      partnerEmployeeId: string;
      partnerName: string;
      submittedCount: number;
      approvedUnpaidTotal: string;
      reimbursedTotal: string;
      pendingApprovalTotal: string;
    }
  >();

  for (const c of claims) {
    const cur = byPartner.get(c.partnerEmployeeId) ?? {
      partnerEmployeeId: c.partnerEmployeeId,
      partnerName: c.partnerName,
      submittedCount: 0,
      approvedUnpaidTotal: "0.00",
      reimbursedTotal: "0.00",
      pendingApprovalTotal: "0.00",
    };
    cur.submittedCount += 1;
    if (c.status === "submitted" || c.status === "queried") {
      cur.pendingApprovalTotal = addMoneyStr(cur.pendingApprovalTotal, c.amount);
    } else if (c.status === "approved" || c.status === "partially_reimbursed") {
      cur.approvedUnpaidTotal = addMoneyStr(cur.approvedUnpaidTotal, c.remainingAmount);
      cur.reimbursedTotal = addMoneyStr(cur.reimbursedTotal, c.reimbursedAmount);
    } else if (c.status === "reimbursed") {
      cur.reimbursedTotal = addMoneyStr(cur.reimbursedTotal, c.reimbursedAmount);
    }
    byPartner.set(c.partnerEmployeeId, cur);
  }
  return [...byPartner.values()];
}

export async function submitPartnerClaim(actor: Actor, rawInput: SubmitPartnerClaimInput): Promise<PartnerClaimDTO> {
  requireAnyPermission(actor, ["finance.partner_claims.submit", "finance.expenses.create"]);
  const input = parseFinanceInput(submitPartnerClaimSchema, rawInput, "Partner claim");
  if (input.expenseDate > todayInTz(actor.timezone)) {
    throw new DomainError("VALIDATION", "Expense date cannot be in the future.");
  }
  const amount = fromMinor(toMinor(input.amount));

  return withTransaction(async (tx) => {
    const claim = await beginIdempotentOperation(tx, {
      companyId: actor.companyId,
      key: input.idempotencyKey,
      operation: "finance.partner_claim.submit",
      requestHash: stableRequestHash("finance.partner_claim.submit", input),
    });
    if (claim.replay) return claim.response as PartnerClaimDTO;

    const [company] = await tx
      .select({ currency: companies.currency })
      .from(companies)
      .where(eq(companies.id, actor.companyId));

    let partnerEmployee;
    if (input.partnerEmployeeId) {
      [partnerEmployee] = await tx
        .select()
        .from(employees)
        .where(
          and(
            eq(employees.companyId, actor.companyId),
            eq(employees.id, input.partnerEmployeeId),
            isNull(employees.archivedAt),
          ),
        );
    } else {
      [partnerEmployee] = await tx
        .select()
        .from(employees)
        .where(
          and(
            eq(employees.companyId, actor.companyId),
            eq(employees.userId, actor.userId),
            isNull(employees.archivedAt),
          ),
        );
    }
    if (!partnerEmployee) {
      throw new DomainError("NOT_FOUND", "Partner employee record was not found for this claim.");
    }

    const [cat] = await tx
      .select({ id: expenseCategories.id, name: expenseCategories.name, active: expenseCategories.active })
      .from(expenseCategories)
      .where(and(eq(expenseCategories.companyId, actor.companyId), eq(expenseCategories.id, input.categoryId)));
    if (!cat || !cat.active) throw new DomainError("CATEGORY_NOT_FOUND", "Active expense category not found.");

    let projectName: string | null = null;
    if (input.projectId) {
      const [proj] = await tx
        .select({ id: projects.id, name: projects.name })
        .from(projects)
        .where(and(eq(projects.companyId, actor.companyId), eq(projects.id, input.projectId)));
      if (!proj) throw new DomainError("PROJECT_NOT_FOUND", "Project not found.");
      projectName = proj.name;
    }

    // Create linked operating expense (one operating expense only — reimbursements never create a second one)
    const expenseCode = await nextExpenseCode(tx, actor.companyId);
    const [expense] = await tx
      .insert(expenses)
      .values({
        companyId: actor.companyId,
        categoryId: cat.id,
        projectId: input.projectId ?? null,
        expenseCode,
        payee: input.payeeName,
        description: input.description,
        expenseDate: input.expenseDate,
        currency: company?.currency ?? "INR",
        total: amount,
        status: "unpaid",
        fundingSource: "partner_personal",
        partnerEmployeeId: partnerEmployee.id,
        approvalStatus: "pending",
        createdBy: actor.userId,
        updatedBy: actor.userId,
      })
      .returning();

    const claimCode = await nextCode(tx, actor.companyId, "CLM");
    const [created] = await tx
      .insert(partnerExpenseClaims)
      .values({
        companyId: actor.companyId,
        claimCode,
        partnerEmployeeId: partnerEmployee.id,
        expenseId: expense.id,
        projectId: input.projectId ?? null,
        categoryId: cat.id,
        payeeName: input.payeeName,
        description: input.description,
        expenseDate: input.expenseDate,
        currency: company?.currency ?? "INR",
        amount,
        reimbursedAmount: "0",
        status: "submitted",
        receiptFileId: input.receiptFileId ?? null,
        submittedBy: actor.userId,
        createdBy: actor.userId,
        updatedBy: actor.userId,
      })
      .returning();

    await tx.insert(financialApprovals).values({
      companyId: actor.companyId,
      entityType: "partner_claim",
      entityId: created.id,
      action: "submitted",
      actorUserId: actor.userId,
    });

    const dto: PartnerClaimDTO = {
      id: created.id,
      claimCode: created.claimCode,
      partnerEmployeeId: partnerEmployee.id,
      partnerName: partnerEmployee.fullName,
      expenseId: expense.id,
      expenseCode,
      projectId: created.projectId,
      projectName,
      categoryId: cat.id,
      categoryName: cat.name,
      payeeName: created.payeeName,
      description: created.description,
      expenseDate: created.expenseDate,
      currency: created.currency,
      amount,
      reimbursedAmount: "0.00",
      remainingAmount: amount,
      status: created.status,
      reviewNotes: null,
      submittedBy: created.submittedBy,
      submittedAt: created.submittedAt,
    };

    await audit.record(tx, {
      actor,
      entity: "partner_claim",
      entityId: created.id,
      action: "finance.partner_claim.submitted",
      after: { claimCode, expenseCode, partnerEmployeeId: partnerEmployee.id, amount },
    });

    await completeIdempotentOperation(tx, claim.id, "partner_claim", created.id, dto);
    return dto;
  });
}

export async function reviewPartnerClaim(actor: Actor, rawInput: ReviewPartnerClaimInput) {
  requirePermission(actor, "finance.partner_claims.approve");
  const input = parseFinanceInput(reviewPartnerClaimSchema, rawInput, "Review partner claim");

  return withTransaction(async (tx) => {
    const [claimRow] = await tx
      .select()
      .from(partnerExpenseClaims)
      .where(and(eq(partnerExpenseClaims.companyId, actor.companyId), eq(partnerExpenseClaims.id, input.claimId)))
      .for("update");
    if (!claimRow) throw new DomainError("NOT_FOUND", "Partner expense claim not found.");
    if (claimRow.status !== "submitted" && claimRow.status !== "queried") {
      throw new DomainError("CONFLICT", "Only submitted or queried claims can be reviewed.");
    }

    const [partnerEmp] = await tx
      .select({ userId: employees.userId })
      .from(employees)
      .where(eq(employees.id, claimRow.partnerEmployeeId));

    // Mandatory non-self approval for personal partner claims
    if (claimRow.submittedBy === actor.userId || partnerEmp?.userId === actor.userId) {
      throw new DomainError("FORBIDDEN", "Partners cannot approve or review their own personal expense claims.");
    }

    const now = new Date();
    const [updated] = await tx
      .update(partnerExpenseClaims)
      .set({
        status: input.decision,
        reviewedBy: actor.userId,
        reviewedAt: now,
        reviewNotes: input.notes ?? null,
        updatedAt: now,
        updatedBy: actor.userId,
      })
      .where(eq(partnerExpenseClaims.id, claimRow.id))
      .returning();

    if (claimRow.expenseId && (input.decision === "approved" || input.decision === "rejected")) {
      await tx
        .update(expenses)
        .set({
          approvalStatus: input.decision,
          approvedBy: input.decision === "approved" ? actor.userId : null,
          approvedAt: input.decision === "approved" ? now : null,
          rejectionReason: input.decision === "rejected" ? input.notes ?? null : null,
          updatedAt: now,
          updatedBy: actor.userId,
        })
        .where(eq(expenses.id, claimRow.expenseId));
    }

    await tx.insert(financialApprovals).values({
      companyId: actor.companyId,
      entityType: "partner_claim",
      entityId: claimRow.id,
      action: input.decision,
      actorUserId: actor.userId,
      comments: input.notes ?? null,
    });

    await audit.record(tx, {
      actor,
      entity: "partner_claim",
      entityId: claimRow.id,
      action: `finance.partner_claim.${input.decision}`,
      before: { status: claimRow.status },
      after: { status: updated.status, reviewNotes: input.notes ?? null },
    });

    return updated;
  });
}

export async function reimbursePartnerClaim(actor: Actor, rawInput: ReimbursePartnerClaimInput) {
  requirePermission(actor, "finance.partner_claims.reimburse");
  const input = parseFinanceInput(reimbursePartnerClaimSchema, rawInput, "Partner reimbursement");
  if (input.reimbursementDate > todayInTz(actor.timezone)) {
    throw new DomainError("VALIDATION", "Reimbursement date cannot be in the future.");
  }
  const amount = fromMinor(toMinor(input.amount));

  return withTransaction(async (tx) => {
    const idemp = await beginIdempotentOperation(tx, {
      companyId: actor.companyId,
      key: input.idempotencyKey,
      operation: "finance.partner_claim.reimburse",
      requestHash: stableRequestHash("finance.partner_claim.reimburse", input),
    });
    if (idemp.replay) return idemp.response as { reimbursementId: string; claimStatus: string; reimbursedAmount: string };

    const [claim] = await tx
      .select()
      .from(partnerExpenseClaims)
      .where(and(eq(partnerExpenseClaims.companyId, actor.companyId), eq(partnerExpenseClaims.id, input.claimId)))
      .for("update");
    if (!claim) throw new DomainError("NOT_FOUND", "Partner expense claim not found.");
    if (claim.status !== "approved" && claim.status !== "partially_reimbursed") {
      throw new DomainError("CONFLICT", "Only approved claims can be reimbursed.");
    }

    const remainingMinor = toMinor(claim.amount) - toMinor(claim.reimbursedAmount);
    if (toMinor(amount) > remainingMinor) {
      throw new DomainError("CONFLICT", "Reimbursement exceeds remaining unpaid claim balance.");
    }

    const account = await resolveAccountForMovement(tx, actor.companyId, input.accountId, actor.userId);
    const [partner] = await tx
      .select({ fullName: employees.fullName })
      .from(employees)
      .where(eq(employees.id, claim.partnerEmployeeId));

    const now = new Date();
    const [reimb] = await tx
      .insert(reimbursements)
      .values({
        companyId: actor.companyId,
        claimId: claim.id,
        accountId: account.id,
        amount,
        reimbursementDate: input.reimbursementDate,
        method: input.method,
        reference: input.reference ?? null,
        notes: input.notes ?? null,
        status: "confirmed",
        confirmedAt: now,
        confirmedBy: actor.userId,
        idempotencyKey: input.idempotencyKey,
        createdBy: actor.userId,
        updatedBy: actor.userId,
      })
      .returning();

    // Post cash movement ONLY (never create a second operating expense!)
    const txn = await postAccountMovement(tx, {
      companyId: actor.companyId,
      accountId: account.id,
      direction: "outflow",
      category: "partner_reimbursement",
      amount,
      currency: claim.currency,
      transactionDate: input.reimbursementDate,
      method: input.method,
      reference: input.reference ?? null,
      counterpartyName: partner?.fullName ?? "Partner",
      description: `Partner reimbursement for ${claim.claimCode} (${claim.description})`,
      sourceType: "reimbursement",
      sourceId: reimb.id,
      projectId: claim.projectId,
      employeeId: claim.partnerEmployeeId,
      categoryId: claim.categoryId,
      actorUserId: actor.userId,
    });

    await tx
      .update(reimbursements)
      .set({ accountTransactionId: txn.id })
      .where(eq(reimbursements.id, reimb.id));

    const newReimbursed = addMoneyStr(claim.reimbursedAmount, amount);
    const newStatus = toMinor(newReimbursed) >= toMinor(claim.amount) ? "reimbursed" : "partially_reimbursed";

    await tx
      .update(partnerExpenseClaims)
      .set({
        reimbursedAmount: newReimbursed,
        status: newStatus,
        updatedAt: now,
        updatedBy: actor.userId,
      })
      .where(eq(partnerExpenseClaims.id, claim.id));

    const response = {
      reimbursementId: reimb.id,
      claimStatus: newStatus,
      reimbursedAmount: newReimbursed,
      accountTransactionId: txn.id,
    };

    await audit.record(tx, {
      actor,
      entity: "partner_claim",
      entityId: claim.id,
      action: "finance.partner_claim.reimbursed",
      before: { status: claim.status, reimbursedAmount: claim.reimbursedAmount },
      after: { status: newStatus, reimbursedAmount: newReimbursed, reimbursementId: reimb.id },
    });

    await completeIdempotentOperation(tx, idemp.id, "reimbursement", reimb.id, response);
    return response;
  });
}

export async function reverseReimbursement(actor: Actor, rawInput: ReverseReimbursementInput) {
  requirePermission(actor, "finance.partner_claims.reimburse");
  const input = parseFinanceInput(reverseReimbursementSchema, rawInput, "Reverse reimbursement");

  return withTransaction(async (tx) => {
    const [reimb] = await tx
      .select()
      .from(reimbursements)
      .where(and(eq(reimbursements.companyId, actor.companyId), eq(reimbursements.id, input.reimbursementId)))
      .for("update");
    if (!reimb) throw new DomainError("NOT_FOUND", "Reimbursement not found.");
    if (reimb.status === "reversed") throw new DomainError("CONFLICT", "Reimbursement is already reversed.");

    const [claim] = await tx
      .select()
      .from(partnerExpenseClaims)
      .where(eq(partnerExpenseClaims.id, reimb.claimId))
      .for("update");
    if (!claim) throw new DomainError("NOT_FOUND", "Linked claim not found.");

    const now = new Date();
    await tx
      .update(reimbursements)
      .set({
        status: "reversed",
        reversedAt: now,
        reversedBy: actor.userId,
        reverseReason: input.reason,
        updatedAt: now,
        updatedBy: actor.userId,
      })
      .where(eq(reimbursements.id, reimb.id));

    await reverseAccountMovement(tx, {
      companyId: actor.companyId,
      sourceType: "reimbursement",
      sourceId: reimb.id,
      direction: "outflow",
      reversedByUserId: actor.userId,
      reason: input.reason,
    });

    const newReimbursed = subMoneyStr(claim.reimbursedAmount, reimb.amount);
    const clampedMinor = Math.max(0, parseSignedMinor(newReimbursed));
    const clamped = fromMinor(clampedMinor);
    const newStatus = clampedMinor === 0 ? "approved" : "partially_reimbursed";

    await tx
      .update(partnerExpenseClaims)
      .set({
        reimbursedAmount: clamped,
        status: newStatus,
        updatedAt: now,
        updatedBy: actor.userId,
      })
      .where(eq(partnerExpenseClaims.id, claim.id));

    await audit.record(tx, {
      actor,
      entity: "partner_claim",
      entityId: claim.id,
      action: "finance.reimbursement.reversed",
      before: { status: claim.status, reimbursedAmount: claim.reimbursedAmount },
      after: { status: newStatus, reimbursedAmount: clamped, reason: input.reason },
    });

    return { reimbursementId: reimb.id, claimStatus: newStatus, reimbursedAmount: clamped };
  });
}
