import "server-only";
import { and, eq, sql } from "drizzle-orm";
import type { Tx } from "@/db";
import { invoices, paymentAllocations, payments } from "@/db/schema";
import { DomainError } from "@/lib/errors";
import { toMinor } from "@/lib/money";

export async function getPaymentAllocatedMinor(tx: Tx, companyId: string, paymentId: string): Promise<bigint> {
  const [row] = await tx
    .select({
      amount: sql<string>`COALESCE(SUM(${paymentAllocations.amount}::numeric), 0)::numeric`,
    })
    .from(paymentAllocations)
    .where(and(eq(paymentAllocations.paymentId, paymentId), eq(paymentAllocations.companyId, companyId)));
  return BigInt(toMinor(row?.amount ?? "0"));
}

/**
 * Allocates all or part of a receipt/advance to an invoice belonging to the same company & client.
 */
export async function allocateReceiptToInvoice(
  tx: Tx,
  input: { companyId: string; paymentId: string; invoiceId: string; amount: string; actorId: string },
): Promise<void> {
  const requestedMinor = toMinor(input.amount);
  if (requestedMinor <= 0) throw new DomainError("VALIDATION", "Allocation amount must be positive.");

  const [payment] = await tx
    .select({
      id: payments.id,
      clientId: payments.clientId,
      invoiceId: payments.invoiceId,
      amount: payments.amount,
      status: payments.status,
    })
    .from(payments)
    .where(and(eq(payments.id, input.paymentId), eq(payments.companyId, input.companyId)))
    .limit(1)
    .for("update");

  if (!payment || payment.status === "reversed") {
    throw new DomainError("CONFLICT", "Allocation must target an active receipt or advance.");
  }
  if (payment.invoiceId && payment.invoiceId !== input.invoiceId) {
    throw new DomainError("CONFLICT", "Single-invoice receipt cannot be allocated to a different invoice.");
  }

  const [inv] = await tx
    .select({ clientId: invoices.clientId, status: invoices.status })
    .from(invoices)
    .where(and(eq(invoices.id, input.invoiceId), eq(invoices.companyId, input.companyId)))
    .limit(1);
  if (!inv) throw new DomainError("INVOICE_NOT_FOUND", "Invoice was not found.");
  if (inv.clientId !== payment.clientId) {
    throw new DomainError("CONFLICT", "Allocation invoice belongs to a different client.");
  }
  if (inv.status !== "issued") {
    throw new DomainError("CONFLICT", "Only issued invoices can receive allocations.");
  }

  const allocatedMinor = await getPaymentAllocatedMinor(tx, input.companyId, input.paymentId);
  if (allocatedMinor + BigInt(requestedMinor) > BigInt(toMinor(payment.amount))) {
    throw new DomainError("CONFLICT", "Allocations cannot exceed the payment amount.");
  }

  await tx.insert(paymentAllocations).values({
    companyId: input.companyId,
    paymentId: input.paymentId,
    invoiceId: input.invoiceId,
    amount: input.amount,
    createdBy: input.actorId,
  });
}
