import "server-only";
import { createHash } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { ZodType } from "zod";
import { withTransaction } from "@/db";
import { expensePayments, expenses } from "@/db/schema";
import type { Actor } from "@/lib/auth/actor";
import { requirePermission } from "@/lib/permissions";
import { todayInTz } from "@/lib/dates";
import { DomainError } from "@/lib/errors";
import { fromMinor, toMinor } from "@/lib/money";
import { beginIdempotentOperation, completeIdempotentOperation } from "@/lib/idempotency/with-idempotency";
import { audit } from "@/modules/audit";
import {
  confirmExpensePaymentSchema,
  expensePaymentDtoSchema,
  recordExpensePaymentSchema,
  reverseExpensePaymentSchema,
  type RecordExpensePaymentInput,
  type ReverseExpensePaymentInput,
} from "./schemas";
import { calcExpenseOutstanding } from "../expenses/balance";
import { assertNotSelfConfirmed } from "../second-person";
import { calcAvailablePaymentAmount } from "../payments/reservations";
import {
  postAccountMovement,
  resolveAccountForMovement,
  reverseAccountMovement,
} from "../transactions/service";

type ExpensePaymentTransaction = Parameters<Parameters<typeof withTransaction>[0]>[0];

export type ExpensePaymentDTO = {
  id: string;
  expenseId: string;
  accountId?: string | null;
  amount: string;
  paymentDate: string;
  method: RecordExpensePaymentInput["method"];
  reference: string | null;
  notes: string | null;
  status: "pending" | "confirmed" | "reversed";
};

function parseInput<T>(schema: ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new DomainError("VALIDATION", "Expense payment input is invalid.", parsed.error.flatten());
  return parsed.data;
}

function toExpensePaymentDTO(value: unknown): ExpensePaymentDTO {
  const parsed = expensePaymentDtoSchema.safeParse(value);
  if (!parsed.success) throw new DomainError("CONFLICT", "Expense payment data could not be returned.");
  return parsed.data;
}

const confirmedExpenseTotal = sql<string>`COALESCE(SUM(CASE WHEN ${expensePayments.status} = 'confirmed' AND ${expensePayments.reversedAt} IS NULL THEN ${expensePayments.amount}::numeric ELSE 0 END), 0)::numeric`;
const pendingExpenseTotal = sql<string>`COALESCE(SUM(CASE WHEN ${expensePayments.status} = 'pending' THEN ${expensePayments.amount}::numeric ELSE 0 END), 0)::numeric`;

async function lockExpense(tx: ExpensePaymentTransaction, companyId: string, expenseId: string) {
  const [expense] = await tx.select({
    id: expenses.id,
    expenseCode: expenses.expenseCode,
    total: expenses.total,
    currency: expenses.currency,
    payee: expenses.payee,
    payeeId: expenses.payeeId,
    projectId: expenses.projectId,
    categoryId: expenses.categoryId,
    description: expenses.description,
    fundingSource: expenses.fundingSource,
    approvalStatus: expenses.approvalStatus,
  }).from(expenses)
    .where(and(
      eq(expenses.id, expenseId),
      eq(expenses.companyId, companyId),
      isNull(expenses.archivedAt),
    )).limit(1).for("update");
  if (!expense) throw new DomainError("EXPENSE_NOT_FOUND", "Expense was not found.");
  return expense;
}

async function getExpensePaymentReservations(tx: ExpensePaymentTransaction, companyId: string, expenseId: string) {
  const [sum] = await tx.select({
    confirmed: confirmedExpenseTotal,
    pending: pendingExpenseTotal,
  }).from(expensePayments).where(and(
    eq(expensePayments.expenseId, expenseId),
    eq(expensePayments.companyId, companyId),
  ));
  return { confirmed: sum?.confirmed ?? "0", pending: sum?.pending ?? "0" };
}

export async function recordExpensePayment(actor: Actor, input: RecordExpensePaymentInput): Promise<ExpensePaymentDTO> {
  requirePermission(actor, "finance.expenses.pay");
  const parsed = parseInput(recordExpensePaymentSchema, input);
  if (parsed.status === "confirmed") await assertNotSelfConfirmed(actor, actor.userId); // recording as already-confirmed is self-confirming
  if (parsed.paymentDate > todayInTz(actor.timezone)) throw new DomainError("VALIDATION", "The payment date cannot be in the future.");
  const amount = fromMinor(toMinor(parsed.amount));
  const requestHash = createHash("sha256").update(JSON.stringify(parsed)).digest("hex");
  return withTransaction(async (tx) => {
    const claim = await beginIdempotentOperation(tx, {
      companyId: actor.companyId,
      key: parsed.idempotencyKey,
      operation: "expensePayment.record",
      requestHash,
    });
    if (claim.replay) return toExpensePaymentDTO(claim.response);

    const expense = await lockExpense(tx, actor.companyId, parsed.expenseId);
    if (expense.fundingSource === "partner_personal") {
      throw new DomainError("CONFLICT", "Partner-paid expenses must be settled via Partner Reimbursements, not direct vendor payments.");
    }
    if (expense.approvalStatus === "pending" || expense.approvalStatus === "rejected") {
      throw new DomainError("CONFLICT", "Expense must be approved before payment can be recorded.");
    }
    const reservations = await getExpensePaymentReservations(tx, actor.companyId, expense.id);
    const available = calcAvailablePaymentAmount(
      toMinor(expense.total),
      toMinor(reservations.confirmed),
      toMinor(reservations.pending),
    );
    if (toMinor(amount) > available) throw new DomainError("CONFLICT", "Payment exceeds the expense balance available after pending payments.");
    const account = await resolveAccountForMovement(tx, actor.companyId, parsed.accountId, actor.userId);
    const now = parsed.status === "confirmed" ? new Date() : null;
    const [payment] = await tx.insert(expensePayments).values({
      companyId: actor.companyId,
      expenseId: parsed.expenseId,
      accountId: account.id,
      payeeId: expense.payeeId,
      amount,
      paymentDate: parsed.paymentDate,
      method: parsed.method,
      reference: parsed.reference ?? null,
      notes: parsed.notes ?? null,
      status: parsed.status,
      initiatedBy: actor.userId,
      approvedBy: now ? actor.userId : null,
      confirmedAt: now,
      confirmedBy: now ? actor.userId : null,
      idempotencyKey: parsed.idempotencyKey,
      createdBy: actor.userId,
      updatedBy: actor.userId,
    }).returning({ id: expensePayments.id });
    if (!payment) throw new DomainError("CONFLICT", "Expense payment could not be recorded.");

    if (parsed.status === "confirmed") {
      await postAccountMovement(tx, {
        companyId: actor.companyId,
        accountId: account.id,
        direction: "outflow",
        category: "expense_payment",
        amount,
        currency: expense.currency,
        transactionDate: parsed.paymentDate,
        method: parsed.method,
        reference: parsed.reference ?? null,
        counterpartyName: expense.payee,
        description: `${expense.expenseCode} — ${expense.description}`,
        sourceType: "expense_payment",
        sourceId: payment.id,
        projectId: expense.projectId,
        payeeId: expense.payeeId,
        categoryId: expense.categoryId,
        actorUserId: actor.userId,
      });
    }

    const dto = toExpensePaymentDTO({
      id: payment.id,
      expenseId: parsed.expenseId,
      accountId: account.id,
      amount,
      paymentDate: parsed.paymentDate,
      method: parsed.method,
      reference: parsed.reference ?? null,
      notes: parsed.notes ?? null,
      status: parsed.status,
    });
    await completeIdempotentOperation(tx, claim.id, "expense_payment", payment.id, dto);
    await audit.record(tx, {
      actor,
      entity: "expense_payment",
      entityId: payment.id,
      action: "expense_payment.recorded",
      after: { expenseId: parsed.expenseId, amount, paymentDate: parsed.paymentDate, method: parsed.method, status: parsed.status },
    });
    return dto;
  });
}

export async function confirmExpensePayment(actor: Actor, paymentId: string): Promise<ExpensePaymentDTO> {
  requirePermission(actor, "finance.expenses.pay");
  const parsed = parseInput(confirmExpensePaymentSchema, { paymentId });
  return withTransaction(async (tx) => {
    const [preflight] = await tx.select({ expenseId: expensePayments.expenseId }).from(expensePayments).where(and(
      eq(expensePayments.id, parsed.paymentId),
      eq(expensePayments.companyId, actor.companyId),
    )).limit(1);
    if (!preflight) throw new DomainError("EXPENSE_PAYMENT_NOT_FOUND", "Expense payment was not found.");
    const expense = await lockExpense(tx, actor.companyId, preflight.expenseId);
    const [payment] = await tx.select().from(expensePayments).where(and(
      eq(expensePayments.id, parsed.paymentId),
      eq(expensePayments.companyId, actor.companyId),
      eq(expensePayments.expenseId, expense.id),
    )).limit(1).for("update");
    if (!payment) throw new DomainError("EXPENSE_PAYMENT_NOT_FOUND", "Expense payment was not found.");
    if (payment.status !== "pending") throw new DomainError("CONFLICT", "Only pending expense payments can be confirmed.");
    await assertNotSelfConfirmed(actor, payment.createdBy);

    const { confirmed } = await getExpensePaymentReservations(tx, actor.companyId, expense.id);
    const outstanding = calcExpenseOutstanding(toMinor(expense.total), toMinor(confirmed));
    if (toMinor(payment.amount) > outstanding) throw new DomainError("CONFLICT", "Payment would overpay this expense.");

    const account = await resolveAccountForMovement(tx, actor.companyId, payment.accountId, actor.userId);
    const now = new Date();
    await tx.update(expensePayments).set({
      accountId: account.id,
      status: "confirmed",
      approvedBy: actor.userId,
      confirmedAt: now,
      confirmedBy: actor.userId,
      updatedAt: now,
      updatedBy: actor.userId,
    }).where(and(eq(expensePayments.id, payment.id), eq(expensePayments.companyId, actor.companyId)));

    await postAccountMovement(tx, {
      companyId: actor.companyId,
      accountId: account.id,
      direction: "outflow",
      category: "expense_payment",
      amount: payment.amount,
      currency: expense.currency,
      transactionDate: payment.paymentDate,
      method: payment.method,
      reference: payment.reference,
      counterpartyName: expense.payee,
      description: `${expense.expenseCode} — ${expense.description}`,
      sourceType: "expense_payment",
      sourceId: payment.id,
      projectId: expense.projectId,
      payeeId: expense.payeeId,
      categoryId: expense.categoryId,
      actorUserId: actor.userId,
    });

    await audit.record(tx, {
      actor,
      entity: "expense_payment",
      entityId: payment.id,
      action: "expense_payment.confirmed",
      before: { status: "pending" },
      after: { status: "confirmed", expenseId: expense.id, accountId: account.id, amount: payment.amount },
    });
    return toExpensePaymentDTO({ ...payment, accountId: account.id, status: "confirmed" });
  });
}

export async function reverseExpensePayment(actor: Actor, input: ReverseExpensePaymentInput): Promise<ExpensePaymentDTO> {
  requirePermission(actor, "finance.expenses.reverse");
  const parsed = parseInput(reverseExpensePaymentSchema, input);
  return withTransaction(async (tx) => {
    const [preflight] = await tx.select({ expenseId: expensePayments.expenseId }).from(expensePayments).where(and(
      eq(expensePayments.id, parsed.paymentId),
      eq(expensePayments.companyId, actor.companyId),
    )).limit(1);
    if (!preflight) throw new DomainError("EXPENSE_PAYMENT_NOT_FOUND", "Expense payment was not found.");
    const expense = await lockExpense(tx, actor.companyId, preflight.expenseId);
    const [payment] = await tx.select().from(expensePayments).where(and(
      eq(expensePayments.id, parsed.paymentId),
      eq(expensePayments.companyId, actor.companyId),
      eq(expensePayments.expenseId, expense.id),
    )).limit(1).for("update");
    if (!payment) throw new DomainError("EXPENSE_PAYMENT_NOT_FOUND", "Expense payment was not found.");
    if (payment.status !== "confirmed") throw new DomainError("CONFLICT", "Only confirmed expense payments can be reversed.");

    const now = new Date();
    await tx.update(expensePayments).set({
      status: "reversed",
      reversedAt: now,
      reversedBy: actor.userId,
      reverseReason: parsed.reason,
      updatedAt: now,
      updatedBy: actor.userId,
    }).where(and(eq(expensePayments.id, payment.id), eq(expensePayments.companyId, actor.companyId)));

    await reverseAccountMovement(tx, {
      companyId: actor.companyId,
      sourceType: "expense_payment",
      sourceId: payment.id,
      direction: "outflow",
      reversedByUserId: actor.userId,
      reason: parsed.reason,
    });

    await audit.record(tx, {
      actor,
      entity: "expense_payment",
      entityId: payment.id,
      action: "expense_payment.reversed",
      before: { status: "confirmed", amount: payment.amount },
      after: { status: "reversed", expenseId: expense.id, reason: parsed.reason },
    });
    return toExpensePaymentDTO({ ...payment, status: "reversed" });
  });
}
