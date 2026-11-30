import "server-only";
import { and, desc, eq, ne, sql } from "drizzle-orm";
import { db, withTransaction } from "@/db";
import {
  clients,
  expenses,
  financeRefunds,
  financialAccounts,
  invoices,
  payees,
  paymentAllocations,
  payments,
} from "@/db/schema";
import type { Actor } from "@/lib/auth/actor";
import { todayInTz } from "@/lib/dates";
import { DomainError } from "@/lib/errors";
import { beginIdempotentOperation, completeIdempotentOperation } from "@/lib/idempotency/with-idempotency";
import { fromMinor, toMinor } from "@/lib/money";
import { requirePermission } from "@/lib/permissions";
import { audit } from "@/modules/audit";
import { assertNotSelfConfirmed } from "../second-person";
import {
  postAccountMovement,
  resolveAccountForMovement,
  reverseAccountMovement,
} from "../transactions/service";
import { parseFinanceInput, stableRequestHash } from "../validation";
import {
  createClientRefundSchema,
  createPayeeRefundSchema,
  reverseRefundSchema,
  type CreateClientRefundInput,
  type CreatePayeeRefundInput,
  type ReverseRefundInput,
} from "./schemas";

export type RefundDTO = {
  id: string;
  direction: "client_refund" | "payee_refund";
  clientId: string | null;
  clientName?: string | null;
  invoiceId: string | null;
  paymentId: string | null;
  payeeId: string | null;
  payeeName?: string | null;
  expenseId: string | null;
  accountId: string;
  accountName?: string | null;
  amount: string;
  refundDate: string;
  method: string;
  reference: string | null;
  reason: string;
  status: "pending" | "confirmed" | "reversed";
};

export async function listRefunds(actor: Actor): Promise<RefundDTO[]> {
  requirePermission(actor, "finance.refunds.read");
  const rows = await db
    .select({
      id: financeRefunds.id,
      direction: financeRefunds.direction,
      clientId: financeRefunds.clientId,
      clientName: clients.name,
      invoiceId: financeRefunds.invoiceId,
      paymentId: financeRefunds.paymentId,
      payeeId: financeRefunds.payeeId,
      payeeName: payees.name,
      expenseId: financeRefunds.expenseId,
      accountId: financeRefunds.accountId,
      accountName: financialAccounts.name,
      amount: financeRefunds.amount,
      refundDate: financeRefunds.refundDate,
      method: financeRefunds.method,
      reference: financeRefunds.reference,
      reason: financeRefunds.reason,
      status: financeRefunds.status,
    })
    .from(financeRefunds)
    .leftJoin(clients, eq(clients.id, financeRefunds.clientId))
    .leftJoin(payees, eq(payees.id, financeRefunds.payeeId))
    .innerJoin(financialAccounts, eq(financialAccounts.id, financeRefunds.accountId))
    .where(eq(financeRefunds.companyId, actor.companyId))
    .orderBy(desc(financeRefunds.refundDate), desc(financeRefunds.createdAt))
    .limit(100);

  return rows.map((r) => ({ ...r, amount: fromMinor(toMinor(r.amount)) }));
}

export async function recordClientRefund(actor: Actor, rawInput: CreateClientRefundInput): Promise<RefundDTO> {
  requirePermission(actor, "finance.refunds.record");
  const input = parseFinanceInput(createClientRefundSchema, rawInput, "Client refund");
  if (input.status === "confirmed") {
    requirePermission(actor, "finance.refunds.confirm");
    await assertNotSelfConfirmed(actor, actor.userId);
  }
  if (input.refundDate > todayInTz(actor.timezone)) {
    throw new DomainError("VALIDATION", "Refund date cannot be in the future.");
  }

  const amount = fromMinor(toMinor(input.amount));

  return withTransaction(async (tx) => {
    const claim = await beginIdempotentOperation(tx, {
      companyId: actor.companyId,
      key: input.idempotencyKey,
      operation: "finance.refund.client",
      requestHash: stableRequestHash("finance.refund.client", input),
    });
    if (claim.replay) return claim.response as RefundDTO;

    const [client] = await tx
      .select({ id: clients.id, name: clients.name })
      .from(clients)
      .where(and(eq(clients.companyId, actor.companyId), eq(clients.id, input.clientId)));
    if (!client) throw new DomainError("CLIENT_NOT_FOUND", "Client was not found.");

    let projectId: string | null = null;
    if (input.invoiceId) {
      const [inv] = await tx
        .select({ id: invoices.id, clientId: invoices.clientId, projectId: invoices.projectId })
        .from(invoices)
        .where(and(eq(invoices.companyId, actor.companyId), eq(invoices.id, input.invoiceId)));
      if (!inv || inv.clientId !== client.id) {
        throw new DomainError("INVOICE_NOT_FOUND", "Invoice does not belong to this client.");
      }
      projectId = inv.projectId;
    }

    if (input.paymentId) {
      const [pmt] = await tx
        .select()
        .from(payments)
        .where(and(eq(payments.companyId, actor.companyId), eq(payments.id, input.paymentId)))
        .for("update");
      if (!pmt || pmt.clientId !== client.id || pmt.status !== "confirmed") {
        throw new DomainError("CONFLICT", "Source receipt must be a confirmed payment from this client.");
      }
      const [allocSum] = await tx
        .select({ total: sql<string>`COALESCE(SUM(${paymentAllocations.amount}::numeric), 0)::numeric` })
        .from(paymentAllocations)
        .where(eq(paymentAllocations.paymentId, pmt.id));
      const [prevRefundSum] = await tx
        .select({ total: sql<string>`COALESCE(SUM(CASE WHEN ${financeRefunds.status} <> 'reversed' THEN ${financeRefunds.amount}::numeric ELSE 0 END), 0)::numeric` })
        .from(financeRefunds)
        .where(eq(financeRefunds.paymentId, pmt.id));
      const refundableMinor = toMinor(pmt.amount) - toMinor(allocSum?.total ?? "0") - toMinor(prevRefundSum?.total ?? "0");
      if (toMinor(amount) > refundableMinor) {
        throw new DomainError("CONFLICT", "Refund exceeds the unallocated refundable balance on the source receipt.");
      }
    } else {
      // Ensure client total confirmed receipts >= prior refunds + this refund
      const [recSum] = await tx
        .select({ total: sql<string>`COALESCE(SUM(${payments.amount}::numeric), 0)::numeric` })
        .from(payments)
        .where(and(eq(payments.companyId, actor.companyId), eq(payments.clientId, client.id), eq(payments.status, "confirmed")));
      const [refSum] = await tx
        .select({ total: sql<string>`COALESCE(SUM(${financeRefunds.amount}::numeric), 0)::numeric` })
        .from(financeRefunds)
        .where(
          and(
            eq(financeRefunds.companyId, actor.companyId),
            eq(financeRefunds.clientId, client.id),
            eq(financeRefunds.direction, "client_refund"),
            ne(financeRefunds.status, "reversed"),
          ),
        );
      if (toMinor(amount) > toMinor(recSum?.total ?? "0") - toMinor(refSum?.total ?? "0")) {
        throw new DomainError("CONFLICT", "Refund exceeds total confirmed receipts from this client.");
      }
    }

    const account = await resolveAccountForMovement(tx, actor.companyId, input.accountId, actor.userId);
    const now = input.status === "confirmed" ? new Date() : null;

    const [row] = await tx
      .insert(financeRefunds)
      .values({
        companyId: actor.companyId,
        direction: "client_refund",
        clientId: client.id,
        invoiceId: input.invoiceId ?? null,
        paymentId: input.paymentId ?? null,
        accountId: account.id,
        amount,
        refundDate: input.refundDate,
        method: input.method,
        reference: input.reference ?? null,
        reason: input.reason,
        status: input.status,
        confirmedAt: now,
        confirmedBy: now ? actor.userId : null,
        idempotencyKey: input.idempotencyKey,
        createdBy: actor.userId,
        updatedBy: actor.userId,
      })
      .returning();

    if (input.status === "confirmed") {
      await postAccountMovement(tx, {
        companyId: actor.companyId,
        accountId: account.id,
        direction: "outflow",
        category: "client_refund",
        amount,
        currency: account.currency,
        transactionDate: input.refundDate,
        method: input.method,
        reference: input.reference ?? null,
        counterpartyName: client.name,
        description: `Client refund to ${client.name}: ${input.reason}`,
        sourceType: "refund",
        sourceId: row.id,
        clientId: client.id,
        projectId,
        actorUserId: actor.userId,
      });
    }

    const dto: RefundDTO = {
      id: row.id,
      direction: row.direction,
      clientId: client.id,
      clientName: client.name,
      invoiceId: row.invoiceId,
      paymentId: row.paymentId,
      payeeId: null,
      payeeName: null,
      expenseId: null,
      accountId: account.id,
      accountName: account.name,
      amount,
      refundDate: row.refundDate,
      method: row.method,
      reference: row.reference,
      reason: row.reason,
      status: row.status,
    };

    await audit.record(tx, {
      actor,
      entity: "finance_refund",
      entityId: row.id,
      action: "finance.refund.client_recorded",
      after: { clientId: client.id, amount, status: row.status },
    });
    await completeIdempotentOperation(tx, claim.id, "finance_refund", row.id, dto);
    return dto;
  });
}

export async function recordPayeeRefund(actor: Actor, rawInput: CreatePayeeRefundInput): Promise<RefundDTO> {
  requirePermission(actor, "finance.refunds.record");
  const input = parseFinanceInput(createPayeeRefundSchema, rawInput, "Payee refund");
  if (input.status === "confirmed") {
    requirePermission(actor, "finance.refunds.confirm");
    await assertNotSelfConfirmed(actor, actor.userId);
  }
  if (input.refundDate > todayInTz(actor.timezone)) {
    throw new DomainError("VALIDATION", "Refund date cannot be in the future.");
  }

  const amount = fromMinor(toMinor(input.amount));

  return withTransaction(async (tx) => {
    const claim = await beginIdempotentOperation(tx, {
      companyId: actor.companyId,
      key: input.idempotencyKey,
      operation: "finance.refund.payee",
      requestHash: stableRequestHash("finance.refund.payee", input),
    });
    if (claim.replay) return claim.response as RefundDTO;

    let payeeName = "Payee";
    let payeeId = input.payeeId ?? null;
    let projectId: string | null = null;
    let categoryId: string | null = null;

    if (input.expenseId) {
      const [exp] = await tx
        .select()
        .from(expenses)
        .where(and(eq(expenses.companyId, actor.companyId), eq(expenses.id, input.expenseId)));
      if (!exp) throw new DomainError("EXPENSE_NOT_FOUND", "Expense not found.");
      payeeId = payeeId ?? exp.payeeId;
      payeeName = exp.payee;
      projectId = exp.projectId;
      categoryId = exp.categoryId;
    }

    if (payeeId) {
      const [p] = await tx
        .select({ id: payees.id, name: payees.name })
        .from(payees)
        .where(and(eq(payees.companyId, actor.companyId), eq(payees.id, payeeId)));
      if (!p) throw new DomainError("NOT_FOUND", "Payee not found.");
      payeeName = p.name;
    }

    const account = await resolveAccountForMovement(tx, actor.companyId, input.accountId, actor.userId);
    const now = input.status === "confirmed" ? new Date() : null;

    const [row] = await tx
      .insert(financeRefunds)
      .values({
        companyId: actor.companyId,
        direction: "payee_refund",
        payeeId,
        expenseId: input.expenseId ?? null,
        accountId: account.id,
        amount,
        refundDate: input.refundDate,
        method: input.method,
        reference: input.reference ?? null,
        reason: input.reason,
        status: input.status,
        confirmedAt: now,
        confirmedBy: now ? actor.userId : null,
        idempotencyKey: input.idempotencyKey,
        createdBy: actor.userId,
        updatedBy: actor.userId,
      })
      .returning();

    if (input.status === "confirmed") {
      await postAccountMovement(tx, {
        companyId: actor.companyId,
        accountId: account.id,
        direction: "inflow",
        category: "payee_refund",
        amount,
        currency: account.currency,
        transactionDate: input.refundDate,
        method: input.method,
        reference: input.reference ?? null,
        counterpartyName: payeeName,
        description: `Refund from ${payeeName}: ${input.reason}`,
        sourceType: "refund",
        sourceId: row.id,
        payeeId,
        projectId,
        categoryId,
        actorUserId: actor.userId,
      });
    }

    const dto: RefundDTO = {
      id: row.id,
      direction: row.direction,
      clientId: null,
      clientName: null,
      invoiceId: null,
      paymentId: null,
      payeeId,
      payeeName,
      expenseId: row.expenseId,
      accountId: account.id,
      accountName: account.name,
      amount,
      refundDate: row.refundDate,
      method: row.method,
      reference: row.reference,
      reason: row.reason,
      status: row.status,
    };

    await audit.record(tx, {
      actor,
      entity: "finance_refund",
      entityId: row.id,
      action: "finance.refund.payee_recorded",
      after: { payeeId, expenseId: row.expenseId, amount, status: row.status },
    });
    await completeIdempotentOperation(tx, claim.id, "finance_refund", row.id, dto);
    return dto;
  });
}

export async function confirmRefund(actor: Actor, refundId: string): Promise<RefundDTO> {
  requirePermission(actor, "finance.refunds.confirm");
  return withTransaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(financeRefunds)
      .where(and(eq(financeRefunds.companyId, actor.companyId), eq(financeRefunds.id, refundId)))
      .for("update");
    if (!row) throw new DomainError("NOT_FOUND", "Refund not found.");
    if (row.status !== "pending") throw new DomainError("CONFLICT", "Only pending refunds can be confirmed.");
    await assertNotSelfConfirmed(actor, row.createdBy);

    const now = new Date();
    const [updated] = await tx
      .update(financeRefunds)
      .set({
        status: "confirmed",
        confirmedAt: now,
        confirmedBy: actor.userId,
        updatedAt: now,
        updatedBy: actor.userId,
      })
      .where(eq(financeRefunds.id, row.id))
      .returning();

    const account = await resolveAccountForMovement(tx, actor.companyId, updated.accountId, actor.userId);
    const direction = updated.direction === "client_refund" ? "outflow" : "inflow";
    await postAccountMovement(tx, {
      companyId: actor.companyId,
      accountId: account.id,
      direction,
      category: updated.direction,
      amount: updated.amount,
      currency: account.currency,
      transactionDate: updated.refundDate,
      method: updated.method,
      reference: updated.reference,
      description: `Confirmed ${updated.direction === "client_refund" ? "client refund" : "payee refund"}: ${updated.reason}`,
      sourceType: "refund",
      sourceId: updated.id,
      clientId: updated.clientId,
      payeeId: updated.payeeId,
      actorUserId: actor.userId,
    });

    await audit.record(tx, {
      actor,
      entity: "finance_refund",
      entityId: updated.id,
      action: "finance.refund.confirmed",
      before: { status: "pending" },
      after: { status: "confirmed", amount: updated.amount },
    });

    return {
      id: updated.id,
      direction: updated.direction,
      clientId: updated.clientId,
      invoiceId: updated.invoiceId,
      paymentId: updated.paymentId,
      payeeId: updated.payeeId,
      expenseId: updated.expenseId,
      accountId: updated.accountId,
      amount: fromMinor(toMinor(updated.amount)),
      refundDate: updated.refundDate,
      method: updated.method,
      reference: updated.reference,
      reason: updated.reason,
      status: updated.status,
    };
  });
}

export async function reverseRefund(actor: Actor, rawInput: ReverseRefundInput): Promise<RefundDTO> {
  requirePermission(actor, "finance.refunds.reverse");
  const input = parseFinanceInput(reverseRefundSchema, rawInput, "Reverse refund");

  return withTransaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(financeRefunds)
      .where(and(eq(financeRefunds.companyId, actor.companyId), eq(financeRefunds.id, input.refundId)))
      .for("update");
    if (!row) throw new DomainError("NOT_FOUND", "Refund not found.");
    if (row.status === "reversed") throw new DomainError("CONFLICT", "Refund is already reversed.");

    const wasConfirmed = row.status === "confirmed";
    const now = new Date();
    const [updated] = await tx
      .update(financeRefunds)
      .set({
        status: "reversed",
        reversedAt: now,
        reversedBy: actor.userId,
        reverseReason: input.reason,
        updatedAt: now,
        updatedBy: actor.userId,
      })
      .where(eq(financeRefunds.id, row.id))
      .returning();

    if (wasConfirmed) {
      await reverseAccountMovement(tx, {
        companyId: actor.companyId,
        sourceType: "refund",
        sourceId: updated.id,
        reversedByUserId: actor.userId,
        reason: input.reason,
      });
    }

    await audit.record(tx, {
      actor,
      entity: "finance_refund",
      entityId: updated.id,
      action: "finance.refund.reversed",
      before: { status: row.status },
      after: { status: "reversed", reason: input.reason },
    });

    return {
      id: updated.id,
      direction: updated.direction,
      clientId: updated.clientId,
      invoiceId: updated.invoiceId,
      paymentId: updated.paymentId,
      payeeId: updated.payeeId,
      expenseId: updated.expenseId,
      accountId: updated.accountId,
      amount: fromMinor(toMinor(updated.amount)),
      refundDate: updated.refundDate,
      method: updated.method,
      reference: updated.reference,
      reason: updated.reason,
      status: updated.status,
    };
  });
}
