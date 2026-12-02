"use server";

import { revalidatePath } from "next/cache";
import { getActor } from "@/lib/auth/actor";
import {
  createPayee,
  financeActionFailure,
  recordExpensePayment,
  recordPayeeRefund,
  reviewExpenseApproval,
  updatePayee,
  type FinanceActionResult,
} from "@/modules/finance";

function text(fd: FormData, name: string): string {
  const v = fd.get(name);
  return typeof v === "string" ? v : "";
}

export async function createPayeeAction(
  _prev: FinanceActionResult<{ id: string }> | null,
  formData: FormData,
): Promise<FinanceActionResult<{ id: string }>> {
  try {
    const actor = await getActor();
    const created = await createPayee(actor, {
      name: text(formData, "name"),
      type: (text(formData, "type") || "vendor") as never,
      email: text(formData, "email") || undefined,
      phone: text(formData, "phone") || undefined,
      taxId: text(formData, "taxId") || undefined,
      defaultCategoryId: text(formData, "defaultCategoryId") || null,
      notes: text(formData, "notes") || undefined,
    });
    revalidatePath("/finance/outgoing");
    return { ok: true, data: { id: created.id } };
  } catch (error) {
    return financeActionFailure(error);
  }
}

export async function updatePayeeAction(
  _prev: FinanceActionResult<{ id: string }> | null,
  formData: FormData,
): Promise<FinanceActionResult<{ id: string }>> {
  try {
    const actor = await getActor();
    const payeeId = text(formData, "payeeId");
    const isActiveVal = text(formData, "isActive");
    await updatePayee(actor, payeeId, {
      name: text(formData, "name") || undefined,
      type: (text(formData, "type") || undefined) as never,
      email: text(formData, "email"),
      phone: text(formData, "phone"),
      taxId: text(formData, "taxId"),
      defaultCategoryId: text(formData, "defaultCategoryId") || null,
      notes: text(formData, "notes"),
      isActive: isActiveVal ? isActiveVal === "true" : undefined,
    });
    revalidatePath("/finance/outgoing");
    return { ok: true, data: { id: payeeId } };
  } catch (error) {
    return financeActionFailure(error);
  }
}

export async function reviewExpenseApprovalAction(
  _prev: FinanceActionResult<{ id: string }> | null,
  formData: FormData,
): Promise<FinanceActionResult<{ id: string }>> {
  try {
    const actor = await getActor();
    const expenseId = text(formData, "expenseId");
    const decision = text(formData, "decision") as "approved" | "rejected";
    await reviewExpenseApproval(actor, {
      expenseId,
      decision,
      comments: text(formData, "comments") || undefined,
    });
    revalidatePath("/finance");
    revalidatePath("/finance/outgoing");
    return { ok: true, data: { id: expenseId } };
  } catch (error) {
    return financeActionFailure(error);
  }
}

export async function payBillQuickAction(
  _prev: FinanceActionResult<{ id: string }> | null,
  formData: FormData,
): Promise<FinanceActionResult<{ id: string }>> {
  try {
    const actor = await getActor();
    const res = await recordExpensePayment(actor, {
      expenseId: text(formData, "expenseId"),
      accountId: text(formData, "accountId") || undefined,
      amount: text(formData, "amount"),
      paymentDate: text(formData, "paymentDate"),
      method: (text(formData, "method") || "bank_transfer") as never,
      reference: text(formData, "reference") || undefined,
      status: (text(formData, "status") || "confirmed") as "pending" | "confirmed",
      idempotencyKey: text(formData, "idempotencyKey") || crypto.randomUUID(),
    });
    revalidatePath("/finance");
    revalidatePath("/finance/outgoing");
    revalidatePath("/finance/transactions");
    return { ok: true, data: { id: res.id } };
  } catch (error) {
    return financeActionFailure(error);
  }
}

export async function recordPayeeRefundAction(
  _prev: FinanceActionResult<{ id: string }> | null,
  formData: FormData,
): Promise<FinanceActionResult<{ id: string }>> {
  try {
    const actor = await getActor();
    const res = await recordPayeeRefund(actor, {
      payeeId: text(formData, "payeeId") || undefined,
      expenseId: text(formData, "expenseId") || undefined,
      accountId: text(formData, "accountId") || undefined,
      amount: text(formData, "amount"),
      refundDate: text(formData, "refundDate"),
      method: (text(formData, "method") || "bank_transfer") as never,
      reference: text(formData, "reference") || undefined,
      reason: text(formData, "reason"),
      status: (text(formData, "status") || "confirmed") as "pending" | "confirmed",
      idempotencyKey: text(formData, "idempotencyKey") || crypto.randomUUID(),
    });
    revalidatePath("/finance/outgoing");
    revalidatePath("/finance/transactions");
    return { ok: true, data: { id: res.id } };
  } catch (error) {
    return financeActionFailure(error);
  }
}
