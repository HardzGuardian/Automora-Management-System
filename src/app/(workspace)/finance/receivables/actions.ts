"use server";

import { revalidatePath } from "next/cache";
import { getActor } from "@/lib/auth/actor";
import {
  allocateAdvanceToInvoices,
  confirmRefund,
  financeActionFailure,
  recordClientRefund,
  recordReceipt,
  reverseRefund,
  type FinanceActionResult,
} from "@/modules/finance";

function text(fd: FormData, name: string): string {
  const v = fd.get(name);
  return typeof v === "string" ? v : "";
}

export async function recordClientAdvanceAction(
  _prev: FinanceActionResult<{ id: string }> | null,
  formData: FormData,
): Promise<FinanceActionResult<{ id: string }>> {
  try {
    const actor = await getActor();
    const invoiceId = text(formData, "invoiceId") || undefined;
    const allocatedAmt = text(formData, "allocatedAmount");
    const amount = text(formData, "amount");
    const rec = await recordReceipt(actor, {
      clientId: text(formData, "clientId"),
      invoiceId: invoiceId && (!allocatedAmt || allocatedAmt === amount) ? invoiceId : undefined,
      accountId: text(formData, "accountId") || undefined,
      isAdvance: true,
      allocations: invoiceId && allocatedAmt ? [{ invoiceId, amount: allocatedAmt }] : undefined,
      amount,
      paymentDate: text(formData, "paymentDate"),
      method: (text(formData, "method") || "bank_transfer") as never,
      reference: text(formData, "reference") || undefined,
      notes: text(formData, "notes") || undefined,
      status: (text(formData, "status") || "confirmed") as "pending" | "confirmed",
      idempotencyKey: text(formData, "idempotencyKey") || crypto.randomUUID(),
    });
    revalidatePath("/finance");
    revalidatePath("/finance/receivables");
    revalidatePath("/finance/transactions");
    return { ok: true, data: { id: rec.id } };
  } catch (error) {
    return financeActionFailure(error);
  }
}

export async function allocateAdvanceAction(
  _prev: FinanceActionResult<{ paymentId: string }> | null,
  formData: FormData,
): Promise<FinanceActionResult<{ paymentId: string }>> {
  try {
    const actor = await getActor();
    const res = await allocateAdvanceToInvoices(actor, {
      paymentId: text(formData, "paymentId"),
      allocations: [{ invoiceId: text(formData, "invoiceId"), amount: text(formData, "amount") }],
    });
    revalidatePath("/finance");
    revalidatePath("/finance/receivables");
    return { ok: true, data: { paymentId: res.paymentId } };
  } catch (error) {
    return financeActionFailure(error);
  }
}

export async function recordClientRefundAction(
  _prev: FinanceActionResult<{ id: string }> | null,
  formData: FormData,
): Promise<FinanceActionResult<{ id: string }>> {
  try {
    const actor = await getActor();
    const res = await recordClientRefund(actor, {
      clientId: text(formData, "clientId"),
      paymentId: text(formData, "paymentId") || undefined,
      invoiceId: text(formData, "invoiceId") || undefined,
      accountId: text(formData, "accountId") || undefined,
      amount: text(formData, "amount"),
      refundDate: text(formData, "refundDate"),
      method: (text(formData, "method") || "bank_transfer") as never,
      reference: text(formData, "reference") || undefined,
      reason: text(formData, "reason"),
      status: (text(formData, "status") || "confirmed") as "pending" | "confirmed",
      idempotencyKey: text(formData, "idempotencyKey") || crypto.randomUUID(),
    });
    revalidatePath("/finance");
    revalidatePath("/finance/receivables");
    revalidatePath("/finance/transactions");
    return { ok: true, data: { id: res.id } };
  } catch (error) {
    return financeActionFailure(error);
  }
}

export async function confirmRefundAction(
  _prev: FinanceActionResult<{ id: string }> | null,
  formData: FormData,
): Promise<FinanceActionResult<{ id: string }>> {
  try {
    const actor = await getActor();
    const id = text(formData, "refundId");
    await confirmRefund(actor, id);
    revalidatePath("/finance/receivables");
    revalidatePath("/finance/outgoing");
    revalidatePath("/finance/transactions");
    return { ok: true, data: { id } };
  } catch (error) {
    return financeActionFailure(error);
  }
}

export async function reverseRefundAction(
  _prev: FinanceActionResult<{ id: string }> | null,
  formData: FormData,
): Promise<FinanceActionResult<{ id: string }>> {
  try {
    const actor = await getActor();
    const id = text(formData, "refundId");
    await reverseRefund(actor, { refundId: id, reason: text(formData, "reason") });
    revalidatePath("/finance/receivables");
    revalidatePath("/finance/outgoing");
    revalidatePath("/finance/transactions");
    return { ok: true, data: { id } };
  } catch (error) {
    return financeActionFailure(error);
  }
}
