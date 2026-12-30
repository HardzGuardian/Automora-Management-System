import "server-only";
import { and, asc, desc, eq, isNull, ne, sql } from "drizzle-orm";
import { db, withTransaction } from "@/db";
import { accountTransactions, expenseCategories, expensePayments, expenses, payees } from "@/db/schema";
import type { Actor } from "@/lib/auth/actor";
import { DomainError } from "@/lib/errors";
import { fromMinor, toMinor } from "@/lib/money";
import { requirePermission } from "@/lib/permissions";
import { audit } from "@/modules/audit";
import { parseFinanceInput, requireAnyPermission, subMoneyStr } from "../validation";
import { createPayeeSchema, updatePayeeSchema, type CreatePayeeInput, type UpdatePayeeInput } from "./schemas";

export type PayeeDTO = {
  id: string;
  name: string;
  type: "vendor" | "contractor" | "partner" | "utility" | "subscription" | "government" | "other";
  email: string | null;
  phone: string | null;
  taxId: string | null;
  defaultCategoryId: string | null;
  defaultCategoryName: string | null;
  defaultPaymentMethod: string | null;
  notes: string | null;
  isActive: boolean;
  totalBilled: string;
  totalPaid: string;
  outstanding: string;
  expenseCount: number;
};

export async function listPayees(actor: Actor, opts: { includeInactive?: boolean } = {}): Promise<PayeeDTO[]> {
  requireAnyPermission(actor, ["finance.payees.read", "finance.payees.manage", "finance.expenses.read", "finance.reports.read"]);
  const filters = [eq(payees.companyId, actor.companyId)];
  if (!opts.includeInactive) filters.push(eq(payees.isActive, true));

  const rows = await db
    .select({
      id: payees.id,
      name: payees.name,
      type: payees.type,
      email: payees.email,
      phone: payees.phone,
      taxId: payees.taxId,
      defaultCategoryId: payees.defaultCategoryId,
      defaultCategoryName: expenseCategories.name,
      defaultPaymentMethod: payees.defaultPaymentMethod,
      notes: payees.notes,
      isActive: payees.isActive,
    })
    .from(payees)
    .leftJoin(expenseCategories, eq(expenseCategories.id, payees.defaultCategoryId))
    .where(and(...filters))
    .orderBy(asc(payees.name));

  if (rows.length === 0) return [];

  const billedRows = await db
    .select({
      payeeId: expenses.payeeId,
      totalBilled: sql<string>`COALESCE(SUM(${expenses.total}::numeric), 0)::numeric`,
      expenseCount: sql<number>`COUNT(*)::int`,
    })
    .from(expenses)
    .where(and(eq(expenses.companyId, actor.companyId), isNull(expenses.archivedAt)))
    .groupBy(expenses.payeeId);

  const paidRows = await db
    .select({
      payeeId: expenses.payeeId,
      totalPaid: sql<string>`COALESCE(SUM(CASE WHEN ${expensePayments.status} = 'confirmed' AND ${expensePayments.reversedAt} IS NULL THEN ${expensePayments.amount}::numeric ELSE 0 END), 0)::numeric`,
    })
    .from(expensePayments)
    .innerJoin(expenses, eq(expenses.id, expensePayments.expenseId))
    .where(and(eq(expensePayments.companyId, actor.companyId), isNull(expenses.archivedAt)))
    .groupBy(expenses.payeeId);

  const billedMap = new Map(billedRows.filter((r) => r.payeeId).map((r) => [r.payeeId!, r]));
  const paidMap = new Map(paidRows.filter((r) => r.payeeId).map((r) => [r.payeeId!, r.totalPaid]));

  return rows.map((r) => {
    const b = billedMap.get(r.id);
    const totalBilled = fromMinor(toMinor(b?.totalBilled ?? "0"));
    const totalPaid = fromMinor(toMinor(paidMap.get(r.id) ?? "0"));
    return {
      ...r,
      totalBilled,
      totalPaid,
      outstanding: subMoneyStr(totalBilled, totalPaid),
      expenseCount: b?.expenseCount ?? 0,
    };
  });
}

export async function createPayee(actor: Actor, rawInput: CreatePayeeInput): Promise<PayeeDTO> {
  requirePermission(actor, "finance.payees.manage");
  const input = parseFinanceInput(createPayeeSchema, rawInput, "Payee");

  return withTransaction(async (tx) => {
    const [dup] = await tx
      .select({ id: payees.id })
      .from(payees)
      .where(and(eq(payees.companyId, actor.companyId), eq(payees.name, input.name)));
    if (dup) throw new DomainError("CONFLICT", `Payee "${input.name}" already exists.`);

    if (input.defaultCategoryId) {
      const [cat] = await tx
        .select({ id: expenseCategories.id })
        .from(expenseCategories)
        .where(and(eq(expenseCategories.companyId, actor.companyId), eq(expenseCategories.id, input.defaultCategoryId)));
      if (!cat) throw new DomainError("EXPENSE_CATEGORY_NOT_FOUND", "Default category was not found.");
    }

    const [created] = await tx
      .insert(payees)
      .values({
        companyId: actor.companyId,
        name: input.name,
        type: input.type,
        email: input.email || null,
        phone: input.phone || null,
        taxId: input.taxId || null,
        defaultCategoryId: input.defaultCategoryId ?? null,
        defaultPaymentMethod: input.defaultPaymentMethod ?? null,
        notes: input.notes || null,
        createdBy: actor.userId,
        updatedBy: actor.userId,
      })
      .returning();

    await audit.record(tx, {
      actor,
      entity: "payee",
      entityId: created.id,
      action: "finance.payee.created",
      after: { name: created.name, type: created.type },
    });

    return {
      id: created.id,
      name: created.name,
      type: created.type,
      email: created.email,
      phone: created.phone,
      taxId: created.taxId,
      defaultCategoryId: created.defaultCategoryId,
      defaultCategoryName: null,
      defaultPaymentMethod: created.defaultPaymentMethod,
      notes: created.notes,
      isActive: created.isActive,
      totalBilled: "0.00",
      totalPaid: "0.00",
      outstanding: "0.00",
      expenseCount: 0,
    };
  });
}

export async function updatePayee(actor: Actor, payeeId: string, rawInput: UpdatePayeeInput) {
  requirePermission(actor, "finance.payees.manage");
  const input = parseFinanceInput(updatePayeeSchema, rawInput, "Payee update");

  return withTransaction(async (tx) => {
    const [before] = await tx
      .select()
      .from(payees)
      .where(and(eq(payees.companyId, actor.companyId), eq(payees.id, payeeId)))
      .for("update");
    if (!before) throw new DomainError("NOT_FOUND", "Payee not found.");

    if (input.name && input.name !== before.name) {
      const [dup] = await tx
        .select({ id: payees.id })
        .from(payees)
        .where(and(eq(payees.companyId, actor.companyId), eq(payees.name, input.name), ne(payees.id, payeeId)));
      if (dup) throw new DomainError("CONFLICT", `Payee "${input.name}" already exists.`);
    }

    const [after] = await tx
      .update(payees)
      .set({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(rawInput.type !== undefined ? { type: input.type } : {}),
        ...(input.email !== undefined ? { email: input.email || null } : {}),
        ...(input.phone !== undefined ? { phone: input.phone || null } : {}),
        ...(input.taxId !== undefined ? { taxId: input.taxId || null } : {}),
        ...(input.defaultCategoryId !== undefined ? { defaultCategoryId: input.defaultCategoryId } : {}),
        ...(input.defaultPaymentMethod !== undefined ? { defaultPaymentMethod: input.defaultPaymentMethod } : {}),
        ...(input.notes !== undefined ? { notes: input.notes || null } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive, archivedAt: input.isActive ? null : new Date() } : {}),
        updatedAt: new Date(),
        updatedBy: actor.userId,
      })
      .where(eq(payees.id, payeeId))
      .returning();

    await audit.record(tx, {
      actor,
      entity: "payee",
      entityId: payeeId,
      action: "finance.payee.updated",
      before: { name: before.name, type: before.type, isActive: before.isActive },
      after: { name: after.name, type: after.type, isActive: after.isActive },
    });

    return after;
  });
}

export async function getPayeeHistory(actor: Actor, payeeId: string) {
  requireAnyPermission(actor, ["finance.payees.read", "finance.payees.manage", "finance.expenses.read"]);
  const [payee] = await db
    .select()
    .from(payees)
    .where(and(eq(payees.companyId, actor.companyId), eq(payees.id, payeeId)));
  if (!payee) throw new DomainError("NOT_FOUND", "Payee not found.");

  const expRows = await db
    .select()
    .from(expenses)
    .where(and(eq(expenses.companyId, actor.companyId), eq(expenses.payeeId, payeeId), isNull(expenses.archivedAt)))
    .orderBy(desc(expenses.expenseDate));

  const txnRows = await db
    .select()
    .from(accountTransactions)
    .where(and(eq(accountTransactions.companyId, actor.companyId), eq(accountTransactions.payeeId, payeeId)))
    .orderBy(desc(accountTransactions.transactionDate), desc(accountTransactions.postedAt))
    .limit(50);

  return { payee, expenses: expRows, transactions: txnRows };
}
