import "server-only";
import { createHash } from "node:crypto";
import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import type { ZodType } from "zod";
import { withTransaction } from "@/db";
import {
  companies,
  employees,
  expenseAllocations,
  expenseCategories,
  expensePayments,
  expenses,
  financialApprovals,
  partnerExpenseClaims,
  payees,
  projects,
} from "@/db/schema";
import type { Actor } from "@/lib/auth/actor";
import { nextCode } from "@/lib/codes";
import { requirePermission } from "@/lib/permissions";
import { DomainError } from "@/lib/errors";
import { fromMinor, toMinor } from "@/lib/money";
import { beginIdempotentOperation, completeIdempotentOperation } from "@/lib/idempotency/with-idempotency";
import { audit } from "@/modules/audit";
import { getExpenseApprovalPolicy } from "@/modules/settings";
import {
  createExpenseSchema,
  expenseDtoSchema,
  updateExpenseSchema,
  type CreateExpenseInput,
  type ExpenseFields,
  type UpdateExpenseInput,
} from "./schemas";
import { nextExpenseCode } from "./numbering";

type ExpenseTransaction = Parameters<Parameters<typeof withTransaction>[0]>[0];

export type ExpenseDTO = {
  id: string;
  expenseCode: string;
  categoryId: string;
  projectId: string | null;
  payeeId?: string | null;
  payee: string;
  description: string;
  expenseDate: string;
  dueDate: string | null;
  total: string;
  status: "unpaid" | "partially_paid" | "paid";
  fundingSource?: "company_account" | "partner_personal" | "employee_advance";
  approvalStatus?: "not_required" | "pending" | "approved" | "rejected";
};

function parseInput<T>(schema: ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new DomainError("VALIDATION", "Expense input is invalid.", parsed.error.flatten());
  return parsed.data;
}

async function validateExpenseRelations(
  tx: ExpenseTransaction,
  companyId: string,
  fields: ExpenseFields,
  existingCategoryId?: string,
): Promise<{ payeeName: string }> {
  const [category] = await tx.select({ id: expenseCategories.id, active: expenseCategories.active }).from(expenseCategories).where(and(
    eq(expenseCategories.id, fields.categoryId),
    eq(expenseCategories.companyId, companyId),
  )).limit(1);
  if (!category || (!category.active && category.id !== existingCategoryId)) {
    throw new DomainError("CATEGORY_NOT_FOUND", "Active expense category was not found.");
  }

  if (fields.projectId) {
    const [project] = await tx.select({ id: projects.id }).from(projects).where(and(
      eq(projects.id, fields.projectId),
      eq(projects.companyId, companyId),
    )).limit(1);
    if (!project) throw new DomainError("PROJECT_NOT_FOUND", "Project was not found.");
  }

  let payeeName = fields.payee;
  if (fields.payeeId) {
    const [payeeRow] = await tx.select({ id: payees.id, name: payees.name }).from(payees).where(and(
      eq(payees.id, fields.payeeId),
      eq(payees.companyId, companyId),
    )).limit(1);
    if (!payeeRow) throw new DomainError("NOT_FOUND", "Payee was not found.");
    payeeName = payeeRow.name;
  }

  if (fields.fundingSource === "partner_personal") {
    if (!fields.partnerEmployeeId) {
      throw new DomainError("VALIDATION", "Select the partner employee who paid personally.");
    }
    const [emp] = await tx.select({ id: employees.id }).from(employees).where(and(
      eq(employees.id, fields.partnerEmployeeId),
      eq(employees.companyId, companyId),
      isNull(employees.archivedAt),
    )).limit(1);
    if (!emp) throw new DomainError("NOT_FOUND", "Partner employee was not found.");
  }

  if (fields.allocations && fields.allocations.length > 0) {
    const allocSumMinor = fields.allocations.reduce((sum, a) => sum + toMinor(a.allocationAmount), 0);
    if (allocSumMinor !== toMinor(fields.total)) {
      throw new DomainError("VALIDATION", "Shared expense allocations must sum to the expense total.");
    }
    const allocProjIds = [...new Set(fields.allocations.map((a) => a.projectId).filter((id): id is string => Boolean(id)))];
    if (allocProjIds.length > 0) {
      const found = await tx.select({ id: projects.id }).from(projects).where(and(eq(projects.companyId, companyId), inArray(projects.id, allocProjIds)));
      if (found.length !== allocProjIds.length) {
        throw new DomainError("PROJECT_NOT_FOUND", "One or more allocated projects were not found.");
      }
    }
  }

  return { payeeName };
}

function toExpenseDTO(row: unknown): ExpenseDTO {
  const parsed = expenseDtoSchema.safeParse(row);
  if (!parsed.success) throw new DomainError("CONFLICT", "Expense data could not be returned.");
  return parsed.data;
}

export async function createExpense(actor: Actor, input: CreateExpenseInput): Promise<ExpenseDTO> {
  requirePermission(actor, "finance.expenses.create");
  const parsed = parseInput(createExpenseSchema, input);
  const total = fromMinor(toMinor(parsed.total));
  const requestHash = createHash("sha256").update(JSON.stringify(parsed)).digest("hex");

  return withTransaction(async (tx) => {
    const claim = await beginIdempotentOperation(tx, {
      companyId: actor.companyId,
      key: parsed.idempotencyKey,
      operation: "expense.create",
      requestHash,
    });
    if (claim.replay) return toExpenseDTO(claim.response);
    const { payeeName } = await validateExpenseRelations(tx, actor.companyId, parsed);
    const [company] = await tx.select({ currency: companies.currency }).from(companies).where(eq(companies.id, actor.companyId));
    const approvalPolicy = await getExpenseApprovalPolicy(actor.companyId);
    const needsApproval =
      parsed.fundingSource === "partner_personal" ||
      (approvalPolicy.requireApproval && toMinor(total) >= toMinor(approvalPolicy.thresholdAmount));
    const approvalStatus = needsApproval ? "pending" : "not_required";

    const expenseCode = await nextExpenseCode(tx, actor.companyId);
    const [expense] = await tx.insert(expenses).values({
      companyId: actor.companyId,
      categoryId: parsed.categoryId,
      projectId: parsed.projectId ?? null,
      payeeId: parsed.payeeId ?? null,
      expenseCode,
      payee: payeeName,
      description: parsed.description,
      expenseDate: parsed.expenseDate,
      dueDate: parsed.dueDate ?? null,
      currency: company?.currency ?? "INR",
      total,
      status: "unpaid",
      fundingSource: parsed.fundingSource,
      partnerEmployeeId: parsed.partnerEmployeeId ?? null,
      approvalStatus,
      createdBy: actor.userId,
      updatedBy: actor.userId,
    }).returning({
      id: expenses.id,
      expenseCode: expenses.expenseCode,
      categoryId: expenses.categoryId,
      projectId: expenses.projectId,
      payeeId: expenses.payeeId,
      payee: expenses.payee,
      description: expenses.description,
      expenseDate: expenses.expenseDate,
      dueDate: expenses.dueDate,
      total: expenses.total,
      status: expenses.status,
      fundingSource: expenses.fundingSource,
      approvalStatus: expenses.approvalStatus,
    });
    if (!expense) throw new DomainError("CONFLICT", "Expense could not be created.");

    if (parsed.allocations && parsed.allocations.length > 0) {
      await tx.insert(expenseAllocations).values(
        parsed.allocations.map((a) => ({
          companyId: actor.companyId,
          expenseId: expense.id,
          projectId: a.projectId ?? null,
          department: a.department ?? null,
          allocationPercent: a.allocationPercent ?? null,
          allocationAmount: fromMinor(toMinor(a.allocationAmount)),
          notes: a.notes ?? null,
          createdBy: actor.userId,
        })),
      );
    }

    if (parsed.fundingSource === "partner_personal" && parsed.partnerEmployeeId) {
      const claimCode = await nextCode(tx, actor.companyId, "CLM");
      await tx.insert(partnerExpenseClaims).values({
        companyId: actor.companyId,
        claimCode,
        partnerEmployeeId: parsed.partnerEmployeeId,
        expenseId: expense.id,
        projectId: expense.projectId,
        categoryId: expense.categoryId,
        payeeName,
        description: expense.description,
        expenseDate: expense.expenseDate,
        currency: company?.currency ?? "INR",
        amount: total,
        reimbursedAmount: "0",
        status: "submitted",
        submittedBy: actor.userId,
        createdBy: actor.userId,
        updatedBy: actor.userId,
      });
    }

    const dto = toExpenseDTO(expense);
    await completeIdempotentOperation(tx, claim.id, "expense", expense.id, dto);
    await audit.record(tx, {
      actor,
      entity: "expense",
      entityId: expense.id,
      action: "expense.created",
      after: { expenseCode, categoryId: expense.categoryId, projectId: expense.projectId, total, status: expense.status, fundingSource: expense.fundingSource },
    });
    return dto;
  });
}

export async function updateExpense(actor: Actor, input: UpdateExpenseInput): Promise<ExpenseDTO> {
  requirePermission(actor, "finance.expenses.update");
  const parsed = parseInput(updateExpenseSchema, input);
  const total = fromMinor(toMinor(parsed.total));
  return withTransaction(async (tx) => {
    const [current] = await tx.select().from(expenses).where(and(
      eq(expenses.id, parsed.expenseId),
      eq(expenses.companyId, actor.companyId),
      isNull(expenses.archivedAt),
    )).limit(1).for("update");
    if (!current) throw new DomainError("EXPENSE_NOT_FOUND", "Expense was not found.");
    const [existingPayment] = await tx.select({ id: expensePayments.id }).from(expensePayments).where(and(
      eq(expensePayments.expenseId, current.id),
      eq(expensePayments.companyId, actor.companyId),
    )).limit(1);
    if (existingPayment) throw new DomainError("CONFLICT", "An expense cannot be edited after a payment has been recorded.");

    const { payeeName } = await validateExpenseRelations(tx, actor.companyId, parsed, current.categoryId);
    const [updated] = await tx.update(expenses).set({
      categoryId: parsed.categoryId,
      projectId: parsed.projectId ?? null,
      payeeId: parsed.payeeId ?? null,
      payee: payeeName,
      description: parsed.description,
      expenseDate: parsed.expenseDate,
      dueDate: parsed.dueDate ?? null,
      total,
      updatedAt: new Date(),
      updatedBy: actor.userId,
    }).where(and(
      eq(expenses.id, current.id),
      eq(expenses.companyId, actor.companyId),
      isNull(expenses.archivedAt),
    )).returning({
      id: expenses.id,
      expenseCode: expenses.expenseCode,
      categoryId: expenses.categoryId,
      projectId: expenses.projectId,
      payeeId: expenses.payeeId,
      payee: expenses.payee,
      description: expenses.description,
      expenseDate: expenses.expenseDate,
      dueDate: expenses.dueDate,
      total: expenses.total,
      status: expenses.status,
      fundingSource: expenses.fundingSource,
      approvalStatus: expenses.approvalStatus,
    });
    if (!updated) throw new DomainError("EXPENSE_NOT_FOUND", "Expense was not found.");
    if (parsed.allocations) {
      await tx.delete(expenseAllocations).where(and(eq(expenseAllocations.companyId, actor.companyId), eq(expenseAllocations.expenseId, current.id)));
      if (parsed.allocations.length > 0) {
        await tx.insert(expenseAllocations).values(
          parsed.allocations.map((a) => ({
            companyId: actor.companyId,
            expenseId: current.id,
            projectId: a.projectId ?? null,
            department: a.department ?? null,
            allocationPercent: a.allocationPercent ?? null,
            allocationAmount: fromMinor(toMinor(a.allocationAmount)),
            notes: a.notes ?? null,
            createdBy: actor.userId,
          })),
        );
      }
    }
    const dto = toExpenseDTO(updated);
    await audit.record(tx, {
      actor,
      entity: "expense",
      entityId: current.id,
      action: "expense.updated",
      before: { categoryId: current.categoryId, projectId: current.projectId, total: current.total, status: current.status },
      after: { categoryId: updated.categoryId, projectId: updated.projectId, total: updated.total, status: updated.status },
    });
    return dto;
  });
}

/**
 * Archives an expense so it leaves the lists and reports. Allowed only while no payment is recorded
 * against it (a paid expense must be reversed first); the row and its history are kept.
 */
export async function archiveExpense(actor: Actor, expenseId: string, reason?: string): Promise<void> {
  requirePermission(actor, "finance.expenses.update");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(expenseId)) throw new DomainError("VALIDATION", "Expense ID is invalid.");
  await withTransaction(async (tx) => {
    const [current] = await tx.select({ id: expenses.id, expenseCode: expenses.expenseCode }).from(expenses).where(and(
      eq(expenses.id, expenseId),
      eq(expenses.companyId, actor.companyId),
      isNull(expenses.archivedAt),
    )).limit(1).for("update");
    if (!current) throw new DomainError("EXPENSE_NOT_FOUND", "Expense was not found.");
    const [live] = await tx.select({ id: expensePayments.id }).from(expensePayments).where(and(
      eq(expensePayments.expenseId, current.id),
      eq(expensePayments.companyId, actor.companyId),
      ne(expensePayments.status, "reversed"),
    )).limit(1);
    if (live) throw new DomainError("CONFLICT", "This expense has a payment recorded. Reverse the payment first, then archive it.");
    const now = new Date();
    await tx.update(expenses).set({ archivedAt: now, updatedAt: now, updatedBy: actor.userId }).where(and(eq(expenses.id, current.id), eq(expenses.companyId, actor.companyId)));
    await audit.record(tx, { actor, entity: "expense", entityId: current.id, action: "expense.archived", after: { expenseCode: current.expenseCode, reason: reason?.trim().slice(0, 300) || null } });
  });
}

export async function reviewExpenseApproval(
  actor: Actor,
  input: { expenseId: string; decision: "approved" | "rejected"; comments?: string },
): Promise<{ expenseId: string; approvalStatus: "approved" | "rejected" }> {
  requirePermission(actor, "finance.expenses.approve");
  if (input.decision === "rejected" && !input.comments?.trim()) {
    throw new DomainError("VALIDATION", "Provide a rejection reason.");
  }

  return withTransaction(async (tx) => {
    const [exp] = await tx
      .select()
      .from(expenses)
      .where(and(eq(expenses.companyId, actor.companyId), eq(expenses.id, input.expenseId), isNull(expenses.archivedAt)))
      .for("update");
    if (!exp) throw new DomainError("EXPENSE_NOT_FOUND", "Expense was not found.");
    if (exp.approvalStatus !== "pending") {
      throw new DomainError("CONFLICT", "Only expenses pending approval can be reviewed.");
    }

    const now = new Date();
    await tx
      .update(expenses)
      .set({
        approvalStatus: input.decision,
        approvedBy: input.decision === "approved" ? actor.userId : null,
        approvedAt: input.decision === "approved" ? now : null,
        rejectionReason: input.decision === "rejected" ? input.comments?.trim() ?? null : null,
        updatedAt: now,
        updatedBy: actor.userId,
      })
      .where(eq(expenses.id, exp.id));

    await tx.insert(financialApprovals).values({
      companyId: actor.companyId,
      entityType: "expense",
      entityId: exp.id,
      action: input.decision,
      actorUserId: actor.userId,
      comments: input.comments?.trim() ?? null,
    });

    await audit.record(tx, {
      actor,
      entity: "expense",
      entityId: exp.id,
      action: `expense.${input.decision}`,
      before: { approvalStatus: exp.approvalStatus },
      after: { approvalStatus: input.decision, comments: input.comments ?? null },
    });

    return { expenseId: exp.id, approvalStatus: input.decision };
  });
}
