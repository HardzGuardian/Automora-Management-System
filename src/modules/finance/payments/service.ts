import "server-only";
import { createHash } from "node:crypto";
import { and, eq, isNull, ne, sql } from "drizzle-orm";
import type { ZodType } from "zod";
import { type Tx, withTransaction } from "@/db";
import {
  clients,
  financeRefunds,
  invoices,
  paymentAllocations,
  payments,
} from "@/db/schema";
import type { Actor } from "@/lib/auth/actor";
import { todayInTz } from "@/lib/dates";
import { DomainError } from "@/lib/errors";
import { beginIdempotentOperation, completeIdempotentOperation } from "@/lib/idempotency/with-idempotency";
import { fromMinor, toMinor } from "@/lib/money";
import { subMoneyStr } from "../validation";
import { requirePermission } from "@/lib/permissions";
import { audit } from "@/modules/audit";
import { calcOutstanding, isReceivableInvoiceState } from "../invoices/balance";
import { notifyPaymentEvent } from "../notify";
import { assertNotSelfConfirmed } from "../second-person";
import {
  postAccountMovement,
  resolveAccountForMovement,
  reverseAccountMovement,
} from "../transactions/service";
import { allocateReceiptToInvoice, getPaymentAllocatedMinor } from "./allocation";
import { calcAvailablePaymentAmount } from "./reservations";
import {
  allocateAdvanceSchema,
  confirmReceiptSchema,
  createReceiptSchema,
  receiptDtoSchema,
  reverseReceiptSchema,
  type AllocateAdvanceInput,
  type CreateReceiptInput,
  type ReverseReceiptInput,
} from "./schemas";

export type ReceiptDTO = {
  id: string;
  clientId?: string;
  invoiceId: string | null;
  accountId?: string | null;
  isAdvance?: boolean;
  amount: string;
  paymentDate: string;
  method: CreateReceiptInput["method"];
  reference: string | null;
  notes: string | null;
  status: "pending" | "confirmed" | "reversed";
};

function parseInput<T>(schema: ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new DomainError("VALIDATION", "Receipt input is invalid.", parsed.error.flatten());
  return parsed.data;
}

const confirmedAllocationTotal = sql<string>`COALESCE(SUM(CASE WHEN ${payments.status} = 'confirmed' AND ${payments.reversedAt} IS NULL THEN ${paymentAllocations.amount}::numeric ELSE 0 END), 0)::numeric`;
const pendingAllocationTotal = sql<string>`COALESCE(SUM(CASE WHEN ${payments.status} = 'pending' THEN ${paymentAllocations.amount}::numeric ELSE 0 END), 0)::numeric`;

async function lockInvoiceForPayment(tx: Tx, companyId: string, invoiceId: string) {
  const rows = await tx
    .select({
      id: invoices.id,
      clientId: invoices.clientId,
      projectId: invoices.projectId,
      invoiceNumber: invoices.invoiceNumber,
      status: invoices.status,
      total: invoices.total,
      currency: invoices.currency,
    })
    .from(invoices)
    .where(and(eq(invoices.id, invoiceId), eq(invoices.companyId, companyId)))
    .limit(1)
    .for("update");
  const invoiceRow = rows[0];
  if (!invoiceRow) throw new DomainError("INVOICE_NOT_FOUND", "Invoice was not found.");
  if (!isReceivableInvoiceState(invoiceRow.status)) {
    throw new DomainError("CONFLICT", "Only issued invoices can receive payments.");
  }
  return invoiceRow;
}

async function getInvoiceReservationTotals(tx: Tx, companyId: string, invoiceId: string) {
  const [reservations] = await tx
    .select({
      confirmed: confirmedAllocationTotal,
      pending: pendingAllocationTotal,
    })
    .from(paymentAllocations)
    .leftJoin(
      payments,
      and(eq(payments.id, paymentAllocations.paymentId), eq(payments.companyId, paymentAllocations.companyId)),
    )
    .where(and(eq(paymentAllocations.invoiceId, invoiceId), eq(paymentAllocations.companyId, companyId)));
  return {
    confirmedMinor: toMinor(reservations?.confirmed ?? "0"),
    pendingMinor: toMinor(reservations?.pending ?? "0"),
  };
}

export async function recordReceipt(actor: Actor, input: CreateReceiptInput): Promise<ReceiptDTO> {
  requirePermission(actor, "finance.payments.record");
  const parsed = parseInput(createReceiptSchema, input);
  if (parsed.status === "confirmed") {
    requirePermission(actor, "finance.payments.confirm");
    await assertNotSelfConfirmed(actor, actor.userId);
  }
  if (parsed.paymentDate > todayInTz(actor.timezone)) {
    throw new DomainError("VALIDATION", "The payment date cannot be in the future.");
  }

  const amountMinor = toMinor(parsed.amount);
  if (amountMinor <= 0) throw new DomainError("VALIDATION", "Receipt amount must be positive.");
  const amount = fromMinor(amountMinor);
  const requestHash = createHash("sha256").update(JSON.stringify(parsed)).digest("hex");

  // Normalize allocations list
  const requestedAllocations: Array<{ invoiceId: string; amount: string }> =
    parsed.allocations && parsed.allocations.length > 0
      ? parsed.allocations
      : parsed.invoiceId
        ? [{ invoiceId: parsed.invoiceId, amount }]
        : [];

  let allocationSumMinor = 0;
  for (const alloc of requestedAllocations) {
    allocationSumMinor += toMinor(alloc.amount);
  }
  if (allocationSumMinor > amountMinor) {
    throw new DomainError("VALIDATION", "Total allocated amount cannot exceed receipt amount.");
  }

  let replayed = false;
  const recorded = await withTransaction(async (tx) => {
    const claim = await beginIdempotentOperation(tx, {
      companyId: actor.companyId,
      key: parsed.idempotencyKey,
      operation: "payment.recordReceipt",
      requestHash,
    });
    if (claim.replay) {
      replayed = true;
      return parseInput(receiptDtoSchema, claim.response);
    }

    // Determine and lock target invoices in deterministic sorted ID order
    const uniqueInvoiceIds = [...new Set(requestedAllocations.map((a) => a.invoiceId))].sort();
    const lockedInvoices = new Map<string, Awaited<ReturnType<typeof lockInvoiceForPayment>>>();
    for (const invId of uniqueInvoiceIds) {
      lockedInvoices.set(invId, await lockInvoiceForPayment(tx, actor.companyId, invId));
    }

    // Determine clientId
    let clientId = parsed.clientId ?? null;
    if (!clientId && parsed.invoiceId) {
      clientId = lockedInvoices.get(parsed.invoiceId)?.clientId ?? null;
    }
    if (!clientId) {
      const firstInv = lockedInvoices.values().next().value;
      clientId = firstInv?.clientId ?? null;
    }
    if (!clientId) throw new DomainError("VALIDATION", "Client is required for receipt.");

    const [client] = await tx
      .select({ id: clients.id, name: clients.name })
      .from(clients)
      .where(and(eq(clients.id, clientId), eq(clients.companyId, actor.companyId)))
      .limit(1);
    if (!client) throw new DomainError("CLIENT_NOT_FOUND", "Client was not found.");

    // Aggregate per-invoice requested allocation to prevent duplicate-line overpayment
    const perInvoiceMinor = new Map<string, number>();
    for (const alloc of requestedAllocations) {
      const inv = lockedInvoices.get(alloc.invoiceId);
      if (!inv || inv.clientId !== client.id) {
        throw new DomainError("CONFLICT", "All allocated invoices must belong to the same client.");
      }
      perInvoiceMinor.set(alloc.invoiceId, (perInvoiceMinor.get(alloc.invoiceId) ?? 0) + toMinor(alloc.amount));
    }
    for (const [invId, reqMinor] of perInvoiceMinor) {
      const inv = lockedInvoices.get(invId)!;
      const resv = await getInvoiceReservationTotals(tx, actor.companyId, invId);
      const availableMinor = calcAvailablePaymentAmount(toMinor(inv.total), resv.confirmedMinor, resv.pendingMinor);
      if (reqMinor > availableMinor) {
        throw new DomainError("CONFLICT", "Receipt exceeds the invoice balance available after pending receipts.");
      }
    }

    const account = await resolveAccountForMovement(tx, actor.companyId, parsed.accountId, actor.userId);
    const isAdvance = Boolean(parsed.isAdvance || requestedAllocations.length === 0 || allocationSumMinor < amountMinor);
    const singleInvoiceId =
      parsed.invoiceId ?? (uniqueInvoiceIds.length === 1 && !isAdvance ? uniqueInvoiceIds[0]! : null);

    const now = parsed.status === "confirmed" ? new Date() : null;
    const [payment] = await tx
      .insert(payments)
      .values({
        companyId: actor.companyId,
        clientId: client.id,
        invoiceId: singleInvoiceId,
        accountId: account.id,
        amount,
        paymentDate: parsed.paymentDate,
        method: parsed.method,
        reference: parsed.reference ?? null,
        notes: parsed.notes ?? null,
        isAdvance,
        status: parsed.status,
        initiatedBy: actor.userId,
        approvedBy: now ? actor.userId : null,
        confirmedAt: now,
        confirmedBy: now ? actor.userId : null,
        idempotencyKey: parsed.idempotencyKey,
        createdBy: actor.userId,
        updatedBy: actor.userId,
      })
      .returning({ id: payments.id });
    if (!payment) throw new DomainError("CONFLICT", "Receipt could not be recorded.");

    for (const [invId, allocMinor] of perInvoiceMinor) {
      await allocateReceiptToInvoice(tx, {
        companyId: actor.companyId,
        paymentId: payment.id,
        invoiceId: invId,
        amount: fromMinor(allocMinor),
        actorId: actor.userId,
      });
    }

    if (parsed.status === "confirmed") {
      const firstInv = uniqueInvoiceIds.length === 1 ? lockedInvoices.get(uniqueInvoiceIds[0]!) : null;
      await postAccountMovement(tx, {
        companyId: actor.companyId,
        accountId: account.id,
        direction: "inflow",
        category: requestedAllocations.length === 0 ? "client_advance" : "invoice_receipt",
        amount,
        currency: firstInv?.currency ?? account.currency,
        transactionDate: parsed.paymentDate,
        method: parsed.method,
        reference: parsed.reference ?? null,
        counterpartyName: client.name,
        description:
          uniqueInvoiceIds.length === 0
            ? `Client advance from ${client.name}`
            : uniqueInvoiceIds.length === 1
              ? `Receipt for ${firstInv?.invoiceNumber ?? "invoice"}`
              : `Multi-invoice receipt (${uniqueInvoiceIds.length} invoices) from ${client.name}`,
        sourceType: "payment",
        sourceId: payment.id,
        clientId: client.id,
        projectId: firstInv?.projectId ?? null,
        actorUserId: actor.userId,
      });
    }

    const receipt: ReceiptDTO = {
      id: payment.id,
      clientId: client.id,
      invoiceId: singleInvoiceId,
      accountId: account.id,
      isAdvance,
      amount,
      paymentDate: parsed.paymentDate,
      method: parsed.method,
      reference: parsed.reference ?? null,
      notes: parsed.notes ?? null,
      status: parsed.status,
    };

    await completeIdempotentOperation(tx, claim.id, "payment", payment.id, receipt);
    await audit.record(tx, {
      actor,
      entity: "payment",
      entityId: payment.id,
      action: "payment.recorded",
      after: {
        clientId: client.id,
        invoiceId: singleInvoiceId,
        accountId: account.id,
        isAdvance,
        amount,
        paymentDate: parsed.paymentDate,
        method: parsed.method,
        status: parsed.status,
      },
    });
    return receipt;
  });

  if (!replayed) {
    await notifyPaymentEvent(actor, {
      kind: recorded.status === "confirmed" ? "confirmed" : "recorded",
      paymentId: recorded.id,
      amount: recorded.amount,
      invoiceId: recorded.invoiceId,
    });
  }
  return recorded;
}

export async function confirmReceipt(actor: Actor, paymentId: string): Promise<ReceiptDTO> {
  requirePermission(actor, "finance.payments.confirm");
  const parsed = parseInput(confirmReceiptSchema, { paymentId });

  const confirmed = await withTransaction(async (tx) => {
    const [payment] = await tx
      .select()
      .from(payments)
      .where(and(eq(payments.id, parsed.paymentId), eq(payments.companyId, actor.companyId)))
      .limit(1)
      .for("update");
    if (!payment) throw new DomainError("PAYMENT_NOT_FOUND", "Receipt was not found.");
    if (payment.status !== "pending") throw new DomainError("CONFLICT", "Only pending receipts can be confirmed.");
    await assertNotSelfConfirmed(actor, payment.createdBy);

    const allocRows = await tx
      .select({ invoiceId: paymentAllocations.invoiceId, amount: paymentAllocations.amount })
      .from(paymentAllocations)
      .where(and(eq(paymentAllocations.companyId, actor.companyId), eq(paymentAllocations.paymentId, payment.id)));

    const invIdsToCheck = [
      ...new Set([
        ...allocRows.map((a) => a.invoiceId),
        ...(payment.invoiceId ? [payment.invoiceId] : []),
      ]),
    ].sort();

    const lockedInvoices = new Map<string, Awaited<ReturnType<typeof lockInvoiceForPayment>>>();
    for (const invId of invIdsToCheck) {
      lockedInvoices.set(invId, await lockInvoiceForPayment(tx, actor.companyId, invId));
    }

    const allocatedByInvoice = new Map<string, number>();
    for (const a of allocRows) {
      allocatedByInvoice.set(a.invoiceId, (allocatedByInvoice.get(a.invoiceId) ?? 0) + toMinor(a.amount));
    }
    if (allocRows.length === 0 && payment.invoiceId) {
      allocatedByInvoice.set(payment.invoiceId, toMinor(payment.amount));
    }

    for (const [invId, reqMinor] of allocatedByInvoice) {
      const inv = lockedInvoices.get(invId)!;
      const [sum] = await tx
        .select({ total: confirmedAllocationTotal })
        .from(paymentAllocations)
        .leftJoin(
          payments,
          and(
            eq(payments.id, paymentAllocations.paymentId),
            eq(payments.companyId, paymentAllocations.companyId),
            eq(payments.status, "confirmed"),
            isNull(payments.reversedAt),
          ),
        )
        .where(and(eq(paymentAllocations.invoiceId, invId), eq(paymentAllocations.companyId, actor.companyId)));
      const outstandingMinor = calcOutstanding(toMinor(inv.total), toMinor(sum?.total ?? "0"));
      if (reqMinor > outstandingMinor) {
        throw new DomainError("CONFLICT", "Receipt would overpay the invoice.");
      }
    }

    const account = await resolveAccountForMovement(tx, actor.companyId, payment.accountId, actor.userId);
    const [client] = await tx
      .select({ name: clients.name })
      .from(clients)
      .where(eq(clients.id, payment.clientId));

    const now = new Date();
    await tx
      .update(payments)
      .set({
        accountId: account.id,
        status: "confirmed",
        approvedBy: actor.userId,
        confirmedAt: now,
        confirmedBy: actor.userId,
        updatedAt: now,
        updatedBy: actor.userId,
      })
      .where(and(eq(payments.id, payment.id), eq(payments.companyId, actor.companyId)));

    const firstInv = invIdsToCheck.length === 1 ? lockedInvoices.get(invIdsToCheck[0]!) : null;
    await postAccountMovement(tx, {
      companyId: actor.companyId,
      accountId: account.id,
      direction: "inflow",
      category: invIdsToCheck.length === 0 ? "client_advance" : "invoice_receipt",
      amount: payment.amount,
      currency: firstInv?.currency ?? account.currency,
      transactionDate: payment.paymentDate,
      method: payment.method,
      reference: payment.reference,
      counterpartyName: client?.name ?? null,
      description:
        invIdsToCheck.length === 0
          ? `Client advance from ${client?.name ?? "Client"}`
          : invIdsToCheck.length === 1
            ? `Receipt for ${firstInv?.invoiceNumber ?? "invoice"}`
            : `Multi-invoice receipt (${invIdsToCheck.length} invoices)`,
      sourceType: "payment",
      sourceId: payment.id,
      clientId: payment.clientId,
      projectId: firstInv?.projectId ?? null,
      actorUserId: actor.userId,
    });

    await audit.record(tx, {
      actor,
      entity: "payment",
      entityId: payment.id,
      action: "payment.confirmed",
      before: { status: "pending" },
      after: { status: "confirmed", invoiceId: payment.invoiceId, accountId: account.id, amount: payment.amount },
    });

    return {
      id: payment.id,
      clientId: payment.clientId,
      invoiceId: payment.invoiceId,
      accountId: account.id,
      isAdvance: payment.isAdvance,
      amount: payment.amount,
      paymentDate: payment.paymentDate,
      method: payment.method,
      reference: payment.reference,
      notes: payment.notes,
      status: "confirmed" as const,
    };
  });

  await notifyPaymentEvent(actor, {
    kind: "confirmed",
    paymentId: confirmed.id,
    amount: confirmed.amount,
    invoiceId: confirmed.invoiceId,
  });
  return confirmed;
}

export async function reverseReceipt(actor: Actor, input: ReverseReceiptInput): Promise<ReceiptDTO> {
  requirePermission(actor, "finance.payments.reverse");
  const parsed = parseInput(reverseReceiptSchema, input);

  return withTransaction(async (tx) => {
    const [payment] = await tx
      .select()
      .from(payments)
      .where(and(eq(payments.id, parsed.paymentId), eq(payments.companyId, actor.companyId)))
      .limit(1)
      .for("update");
    if (!payment) throw new DomainError("PAYMENT_NOT_FOUND", "Receipt was not found.");
    if (payment.status !== "confirmed") {
      throw new DomainError("CONFLICT", "Only confirmed receipts can be reversed.");
    }

    const [activeRefund] = await tx
      .select({ id: financeRefunds.id })
      .from(financeRefunds)
      .where(
        and(
          eq(financeRefunds.companyId, actor.companyId),
          eq(financeRefunds.paymentId, payment.id),
          ne(financeRefunds.status, "reversed"),
        ),
      )
      .limit(1);
    if (activeRefund) {
      throw new DomainError("CONFLICT", "Cannot reverse a receipt that already has an active refund linked to it.");
    }

    const now = new Date();
    await tx
      .update(payments)
      .set({
        status: "reversed",
        reversedAt: now,
        reversedBy: actor.userId,
        reverseReason: parsed.reason,
        updatedAt: now,
        updatedBy: actor.userId,
      })
      .where(and(eq(payments.id, payment.id), eq(payments.companyId, actor.companyId), eq(payments.status, "confirmed")));

    await reverseAccountMovement(tx, {
      companyId: actor.companyId,
      sourceType: "payment",
      sourceId: payment.id,
      direction: "inflow",
      reversedByUserId: actor.userId,
      reason: parsed.reason,
    });

    await audit.record(tx, {
      actor,
      entity: "payment",
      entityId: payment.id,
      action: "payment.reversed",
      before: { status: "confirmed", amount: payment.amount },
      after: { status: "reversed", invoiceId: payment.invoiceId, reason: parsed.reason },
    });

    return {
      id: payment.id,
      clientId: payment.clientId,
      invoiceId: payment.invoiceId,
      accountId: payment.accountId,
      isAdvance: payment.isAdvance,
      amount: payment.amount,
      paymentDate: payment.paymentDate,
      method: payment.method,
      reference: payment.reference,
      notes: payment.notes,
      status: "reversed",
    };
  });
}

export async function voidPendingReceipt(actor: Actor, input: ReverseReceiptInput): Promise<ReceiptDTO> {
  if (!actor.permissions.has("finance.payments.record") && !actor.permissions.has("finance.payments.reverse")) {
    requirePermission(actor, "finance.payments.record");
  }
  const parsed = parseInput(reverseReceiptSchema, input);

  const voided = await withTransaction(async (tx) => {
    const [payment] = await tx
      .select()
      .from(payments)
      .where(and(eq(payments.id, parsed.paymentId), eq(payments.companyId, actor.companyId)))
      .limit(1)
      .for("update");
    if (!payment) throw new DomainError("PAYMENT_NOT_FOUND", "Receipt was not found.");
    if (payment.status !== "pending") throw new DomainError("CONFLICT", "Only pending receipts can be voided.");

    const now = new Date();
    await tx
      .update(payments)
      .set({
        status: "reversed",
        reversedAt: now,
        reversedBy: actor.userId,
        reverseReason: `Voided before confirmation: ${parsed.reason}`,
        updatedAt: now,
        updatedBy: actor.userId,
      })
      .where(and(eq(payments.id, payment.id), eq(payments.companyId, actor.companyId), eq(payments.status, "pending")));

    await audit.record(tx, {
      actor,
      entity: "payment",
      entityId: payment.id,
      action: "payment.voided",
      before: { status: "pending", amount: payment.amount },
      after: { status: "reversed", invoiceId: payment.invoiceId, reason: parsed.reason },
    });

    return {
      id: payment.id,
      clientId: payment.clientId,
      invoiceId: payment.invoiceId,
      accountId: payment.accountId,
      isAdvance: payment.isAdvance,
      amount: payment.amount,
      paymentDate: payment.paymentDate,
      method: payment.method,
      reference: payment.reference,
      notes: payment.notes,
      status: "reversed" as const,
    };
  });

  await notifyPaymentEvent(actor, {
    kind: "voided",
    paymentId: voided.id,
    amount: voided.amount,
    invoiceId: voided.invoiceId,
  });
  return voided;
}

/**
 * Allocates remaining unallocated balance from an existing confirmed receipt / client advance
 * onto one or more issued invoices of the same client.
 */
export async function allocateAdvanceToInvoices(actor: Actor, input: AllocateAdvanceInput) {
  requirePermission(actor, "finance.payments.record");
  const parsed = parseInput(allocateAdvanceSchema, input);

  return withTransaction(async (tx) => {
    const [payment] = await tx
      .select()
      .from(payments)
      .where(and(eq(payments.id, parsed.paymentId), eq(payments.companyId, actor.companyId)))
      .limit(1)
      .for("update");
    if (!payment) throw new DomainError("PAYMENT_NOT_FOUND", "Client advance or receipt not found.");
    if (payment.status !== "confirmed" || payment.reversedAt) {
      throw new DomainError("CONFLICT", "Only active confirmed advances can be allocated.");
    }
    if (payment.invoiceId) {
      throw new DomainError("CONFLICT", "Single-invoice receipts cannot be re-allocated as advances.");
    }

    const [refundedRow] = await tx
      .select({
        total: sql<string>`COALESCE(SUM(CASE WHEN ${financeRefunds.status} <> 'reversed' THEN ${financeRefunds.amount}::numeric ELSE 0 END), 0)::numeric`,
      })
      .from(financeRefunds)
      .where(and(eq(financeRefunds.companyId, actor.companyId), eq(financeRefunds.paymentId, payment.id)));

    const alreadyAllocatedMinor = await getPaymentAllocatedMinor(tx, actor.companyId, payment.id);
    const refundedMinor = BigInt(toMinor(refundedRow?.total ?? "0"));
    const remainingMinor = BigInt(toMinor(payment.amount)) - alreadyAllocatedMinor - refundedMinor;

    const invIds = [...new Set(parsed.allocations.map((a) => a.invoiceId))].sort();
    const locked = new Map<string, Awaited<ReturnType<typeof lockInvoiceForPayment>>>();
    for (const id of invIds) {
      const inv = await lockInvoiceForPayment(tx, actor.companyId, id);
      if (inv.clientId !== payment.clientId) {
        throw new DomainError("CONFLICT", "Target invoice belongs to a different client.");
      }
      locked.set(id, inv);
    }

    let requestTotalMinor = BigInt(0);
    const perInv = new Map<string, number>();
    for (const item of parsed.allocations) {
      const m = toMinor(item.amount);
      requestTotalMinor += BigInt(m);
      perInv.set(item.invoiceId, (perInv.get(item.invoiceId) ?? 0) + m);
    }
    if (requestTotalMinor > remainingMinor) {
      throw new DomainError("CONFLICT", "Requested allocations exceed available unallocated advance balance.");
    }

    for (const [invId, m] of perInv) {
      const inv = locked.get(invId)!;
      const resv = await getInvoiceReservationTotals(tx, actor.companyId, invId);
      const availableMinor = calcAvailablePaymentAmount(toMinor(inv.total), resv.confirmedMinor, resv.pendingMinor);
      if (m > availableMinor) {
        throw new DomainError("CONFLICT", "Allocation exceeds invoice available balance.");
      }
      await allocateReceiptToInvoice(tx, {
        companyId: actor.companyId,
        paymentId: payment.id,
        invoiceId: invId,
        amount: fromMinor(m),
        actorId: actor.userId,
      });
    }

    await audit.record(tx, {
      actor,
      entity: "payment",
      entityId: payment.id,
      action: "payment.advance_allocated",
      after: { allocations: parsed.allocations },
    });

    const newAllocatedMinor = alreadyAllocatedMinor + requestTotalMinor;
    return {
      paymentId: payment.id,
      allocatedTotal: fromMinor(Number(newAllocatedMinor)),
      remainingUnallocated: subMoneyStr(payment.amount, fromMinor(Number(newAllocatedMinor + refundedMinor))),
    };
  });
}
